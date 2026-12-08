use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{ipc::Channel, AppHandle};

static REQUESTS: once_cell::sync::Lazy<Mutex<HashMap<String, Arc<AtomicBool>>>> =
    once_cell::sync::Lazy::new(|| Mutex::new(HashMap::new()));

fn connection_failure(error: &reqwest::Error, target: &str) -> String {
    use std::error::Error;
    let mut details = String::new();
    let mut source: Option<&(dyn Error + 'static)> = Some(error);
    while let Some(current) = source {
        details.push_str(&current.to_string().to_lowercase());
        source = current.source();
    }
    // Classify internally; never expose error chains containing URLs or keys.
    let (code, message) = if error.is_timeout() {
        (
            "SERVICE_TIMEOUT",
            "连接超时，请检查服务、代理或隧道是否在线",
        )
    } else if details.contains("certificate") || details.contains("certinvalid") {
        (
            "SERVICE_CERTIFICATE",
            "证书验证失败，请检查服务证书和系统信任链",
        )
    } else if details.contains("tls") || details.contains("handshake") {
        (
            "SERVICE_TLS",
            "TLS 握手失败，请核对域名是否生效、隧道地址是否有效，以及代理连接",
        )
    } else if details.contains("dns") || details.contains("resolve") || details.contains("lookup") {
        ("SERVICE_DNS", "域名解析失败，请核对服务域名和隧道地址")
    } else if error.is_connect() {
        (
            "SERVICE_CONNECT",
            "无法建立连接，请检查服务监听端口、防火墙和代理是否启动",
        )
    } else if error.is_builder() {
        (
            "SERVICE_REQUEST",
            "请求配置无效，请检查服务地址和访问密钥格式",
        )
    } else {
        ("SERVICE_NETWORK", "网络请求失败，请检查反向代理和服务状态")
    };
    format!("{code} [{target}]: {message}")
}

fn is_local_service(url: &reqwest::Url) -> bool {
    let host = url.host_str().unwrap_or_default().trim_matches(['[', ']']);
    host.eq_ignore_ascii_case("localhost")
        || match host.parse::<std::net::IpAddr>() {
            Ok(std::net::IpAddr::V4(ip)) => {
                ip.is_loopback() || ip.is_private() || ip.is_link_local()
            }
            Ok(std::net::IpAddr::V6(ip)) => {
                ip.is_loopback() || ip.is_unique_local() || ip.is_unicast_link_local()
            }
            Err(_) => false,
        }
}

fn credential(id: &str) -> Result<keyring::Entry, String> {
    if id.len() > 80
        || !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
    {
        return Err("Invalid extension ID".into());
    }
    keyring::Entry::new("com.mokidown.extensions", id).map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn extension_set_credential(id: String, value: String) -> Result<(), String> {
    credential(&id)?
        .set_password(&value)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn extension_delete_credential(id: String) -> Result<(), String> {
    match credential(&id)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

#[derive(Serialize)]
pub struct HttpResponse {
    status: u16,
    body: String,
}

#[tauri::command]
pub async fn extension_cancel_request(request_id: String) -> Result<(), String> {
    if let Some(flag) = REQUESTS.lock().map_err(|e| e.to_string())?.get(&request_id) {
        flag.store(true, Ordering::SeqCst);
    }
    Ok(())
}

#[tauri::command]
pub async fn extension_http_request(
    url: String,
    method: String,
    body: Option<String>,
    credential_id: Option<String>,
    request_id: Option<String>,
) -> Result<HttpResponse, String> {
    let cancelled = Arc::new(AtomicBool::new(false));
    if let Some(id) = &request_id {
        REQUESTS
            .lock()
            .map_err(|e| e.to_string())?
            .insert(id.clone(), cancelled.clone());
    }
    let result = tauri::async_runtime::spawn_blocking(move || {
        let parsed = reqwest::Url::parse(&url).map_err(|_| "Invalid URL")?;
        if !["https", "http"].contains(&parsed.scheme())
            || !parsed.username().is_empty()
            || parsed.password().is_some()
        {
            return Err("Service URL must use HTTP or HTTPS without embedded credentials".into());
        }
        if !["GET", "PUT", "POST", "DELETE"].contains(&method.as_str())
            || body.as_ref().is_some_and(|b| b.len() > 4 * 1024 * 1024)
        {
            return Err("Invalid method or request too large".into());
        }
        if cancelled.load(Ordering::SeqCst) {
            return Err("Plugin stopped".into());
        }
        let target = format!(
            "{}:{}",
            parsed.host_str().unwrap_or_default(),
            parsed.port_or_known_default().unwrap_or(0)
        );
        let mut builder = reqwest::blocking::Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(30))
            .redirect(if credential_id.is_some() {
                reqwest::redirect::Policy::none()
            } else {
                reqwest::redirect::Policy::limited(5)
            });
        // Local/LAN office traffic must not be sent to an Internet proxy.
        if is_local_service(&parsed) {
            builder = builder.no_proxy();
        }
        let client = builder
            .build()
            .map_err(|_| "Could not create HTTP client")?;
        let mut request = client.request(method.parse().map_err(|_| "Invalid method")?, parsed);
        if let Some(id) = credential_id {
            let token = credential(&id)?
                .get_password()
                .map_err(|_| "Configure the plugin access key first")?;
            request = request.bearer_auth(token);
        }
        if let Some(body) = body {
            request = request
                .header("Content-Type", "application/json")
                .body(body);
        }
        let response = request
            .send()
            .map_err(|error| connection_failure(&error, &target))?;
        let status = response.status().as_u16();
        let mut bytes = Vec::new();
        response
            .take(4 * 1024 * 1024 + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| "Could not read service response")?;
        if bytes.len() > 4 * 1024 * 1024 {
            return Err("Service response exceeds 4 MiB".into());
        }
        if cancelled.load(Ordering::SeqCst) {
            return Err("Plugin stopped".into());
        }
        Ok(HttpResponse {
            status,
            body: String::from_utf8(bytes).map_err(|_| "Service response is not UTF-8")?,
        })
    })
    .await
    .map_err(|e| e.to_string())?;
    if let Some(id) = request_id {
        REQUESTS.lock().map_err(|e| e.to_string())?.remove(&id);
    }
    result
}

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum StreamEvent {
    Status { status: u16 },
    Chunk { text: String },
}

/// Streams a service response body to the plugin as UTF-8 chunks.
///
/// Chunks are decoded incrementally so multi-byte characters split across
/// network reads are never corrupted.
#[tauri::command]
pub async fn extension_http_stream(
    url: String,
    method: String,
    body: Option<String>,
    credential_id: Option<String>,
    request_id: Option<String>,
    events: Channel<StreamEvent>,
) -> Result<(), String> {
    let cancelled = Arc::new(AtomicBool::new(false));
    if let Some(id) = &request_id {
        REQUESTS
            .lock()
            .map_err(|e| e.to_string())?
            .insert(id.clone(), cancelled.clone());
    }
    let result = tauri::async_runtime::spawn_blocking(move || {
        let parsed = reqwest::Url::parse(&url).map_err(|_| "Invalid URL")?;
        if !["https", "http"].contains(&parsed.scheme())
            || !parsed.username().is_empty()
            || parsed.password().is_some()
        {
            return Err("Service URL must use HTTP or HTTPS without embedded credentials".into());
        }
        if !["GET", "PUT", "POST", "DELETE"].contains(&method.as_str())
            || body.as_ref().is_some_and(|b| b.len() > 4 * 1024 * 1024)
        {
            return Err("Invalid method or request too large".into());
        }
        if cancelled.load(Ordering::SeqCst) {
            return Err("Plugin stopped".into());
        }
        let target = format!(
            "{}:{}",
            parsed.host_str().unwrap_or_default(),
            parsed.port_or_known_default().unwrap_or(0)
        );
        let mut builder = reqwest::blocking::Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(300))
            .redirect(if credential_id.is_some() {
                reqwest::redirect::Policy::none()
            } else {
                reqwest::redirect::Policy::limited(5)
            });
        if is_local_service(&parsed) {
            builder = builder.no_proxy();
        }
        let client = builder
            .build()
            .map_err(|_| "Could not create HTTP client")?;
        let mut request = client.request(method.parse().map_err(|_| "Invalid method")?, parsed);
        if let Some(id) = credential_id {
            let token = credential(&id)?
                .get_password()
                .map_err(|_| "Configure the plugin access key first")?;
            request = request.bearer_auth(token);
        }
        if let Some(body) = body {
            request = request
                .header("Content-Type", "application/json")
                .body(body);
        }
        let mut response = request
            .send()
            .map_err(|error| connection_failure(&error, &target))?;
        events
            .send(StreamEvent::Status {
                status: response.status().as_u16(),
            })
            .map_err(|_| "Plugin stopped")?;
        let mut buf = [0u8; 8192];
        let mut pending: Vec<u8> = Vec::new();
        let mut total = 0usize;
        loop {
            if cancelled.load(Ordering::SeqCst) {
                return Err("Plugin stopped".into());
            }
            let read = response
                .read(&mut buf)
                .map_err(|_| "Could not read service response")?;
            if read == 0 {
                break;
            }
            total += read;
            if total > 4 * 1024 * 1024 {
                return Err("Service response exceeds 4 MiB".into());
            }
            pending.extend_from_slice(&buf[..read]);
            match std::str::from_utf8(&pending) {
                Ok(text) => {
                    if !text.is_empty() {
                        events
                            .send(StreamEvent::Chunk {
                                text: text.to_string(),
                            })
                            .map_err(|_| "Plugin stopped")?;
                    }
                    pending.clear();
                }
                Err(error) => {
                    let valid = error.valid_up_to();
                    if valid > 0 {
                        let text = std::str::from_utf8(&pending[..valid])
                            .unwrap_or_default()
                            .to_string();
                        events
                            .send(StreamEvent::Chunk { text })
                            .map_err(|_| "Plugin stopped")?;
                        pending.drain(..valid);
                    }
                    if error.error_len().is_some() {
                        return Err("Service response is not UTF-8".into());
                    }
                }
            }
        }
        if !pending.is_empty() {
            let text = String::from_utf8(pending).map_err(|_| "Service response is not UTF-8")?;
            events
                .send(StreamEvent::Chunk { text })
                .map_err(|_| "Plugin stopped")?;
        }
        if cancelled.load(Ordering::SeqCst) {
            return Err("Plugin stopped".into());
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?;
    if let Some(id) = request_id {
        REQUESTS.lock().map_err(|e| e.to_string())?.remove(&id);
    }
    result
}

/// History snapshots are keyed by the editor's tab path, which never carries the
/// Windows verbatim (`\\?\`) prefix produced by `canonicalize`.
fn history_file_path(target: &Path) -> String {
    let text = target.to_string_lossy();
    if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else if let Some(rest) = text.strip_prefix(r"\\?\") {
        rest.to_string()
    } else {
        text.to_string()
    }
}

fn resolve_path(root: &Path, relative: &str) -> Result<PathBuf, String> {
    let root = root
        .canonicalize()
        .map_err(|_| "Workspace is unavailable")?;
    if !root.is_dir() {
        return Err("Workspace must be a directory".into());
    }
    let relative = Path::new(relative);
    if relative
        .components()
        .any(|part| !matches!(part, Component::Normal(_)))
    {
        return Err("Only relative paths without traversal are allowed".into());
    }
    let mut target = root.clone();
    for part in relative.components() {
        target.push(part);
        if let Ok(metadata) = fs::symlink_metadata(&target) {
            if metadata.file_type().is_symlink()
                || !target
                    .canonicalize()
                    .map_err(|_| "Invalid path")?
                    .starts_with(&root)
            {
                return Err("Path escapes the selected workspace".into());
            }
        }
    }
    Ok(target)
}

const WORKSPACE_LIST_MAX_ENTRIES: usize = 2000;
const WORKSPACE_LIST_MAX_DEPTH: u32 = 4;
const WORKSPACE_SEARCH_MAX_MATCHES: usize = 50;
const WORKSPACE_SEARCH_MAX_FILES: usize = 800;
const WORKSPACE_SEARCH_MAX_FILE_BYTES: u64 = 1024 * 1024;
const WORKSPACE_SEARCH_PREVIEW_CHARS: usize = 160;

fn relative_display(path: &Path, root: &Path) -> String {
    path.strip_prefix(root)
        .unwrap_or(path)
        .to_string_lossy()
        .replace('\\', "/")
}

fn list_workspace(root: &Path, target: &Path, max_depth: u32) -> Vec<serde_json::Value> {
    // Depth-limited walk so agents can map the workspace in one call.
    let max_depth = max_depth.clamp(1, WORKSPACE_LIST_MAX_DEPTH) as usize;
    let mut entries = Vec::new();
    let mut stack = vec![(target.to_path_buf(), 0usize)];
    while let Some((directory, level)) = stack.pop() {
        let Ok(read) = fs::read_dir(&directory) else {
            continue;
        };
        for entry in read.flatten() {
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_symlink() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with('.') {
                continue;
            }
            entries.push(serde_json::json!({
                "name": name,
                "directory": kind.is_dir(),
                "path": relative_display(&entry.path(), root),
            }));
            if entries.len() >= WORKSPACE_LIST_MAX_ENTRIES {
                return entries;
            }
            if kind.is_dir() && level + 1 < max_depth {
                stack.push((entry.path(), level + 1));
            }
        }
    }
    entries
}

fn search_workspace(
    root: &Path,
    target: &Path,
    needle: &str,
    allowed: &[String],
) -> Vec<serde_json::Value> {
    let mut matches = Vec::new();
    let mut scanned = 0usize;
    let mut stack = vec![target.to_path_buf()];
    'walk: while let Some(directory) = stack.pop() {
        let Ok(read) = fs::read_dir(&directory) else {
            continue;
        };
        for entry in read.flatten() {
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_symlink() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with('.') {
                continue;
            }
            let file = entry.path();
            if kind.is_dir() {
                stack.push(file);
                continue;
            }
            let lowered = name.to_lowercase();
            if !allowed
                .iter()
                .any(|extension| lowered.ends_with(&format!(".{extension}")))
            {
                continue;
            }
            scanned += 1;
            if scanned > WORKSPACE_SEARCH_MAX_FILES {
                break 'walk;
            }
            if entry.metadata().map(|m| m.len()).unwrap_or(0) > WORKSPACE_SEARCH_MAX_FILE_BYTES {
                continue;
            }
            let Ok(text) = fs::read_to_string(&file) else {
                continue;
            };
            for (index, line) in text.lines().enumerate() {
                if !line.to_lowercase().contains(needle) {
                    continue;
                }
                let preview: String = line
                    .trim()
                    .chars()
                    .take(WORKSPACE_SEARCH_PREVIEW_CHARS)
                    .collect();
                matches.push(serde_json::json!({
                    "path": relative_display(&file, root),
                    "line": index + 1,
                    "preview": preview,
                }));
                if matches.len() >= WORKSPACE_SEARCH_MAX_MATCHES {
                    break 'walk;
                }
            }
        }
    }
    matches
}

#[tauri::command]
pub async fn extension_workspace(
    app: AppHandle,
    root: String,
    path: String,
    action: String,
    content: Option<String>,
    expected_hash: Option<String>,
    query: Option<String>,
    depth: Option<u32>,
    extensions: Option<Vec<String>>,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root_path = PathBuf::from(&root)
            .canonicalize()
            .map_err(|_| "Workspace is unavailable")?;
        let target = resolve_path(Path::new(&root), &path)?;
        if action == "list" {
            let entries = list_workspace(&root_path, &target, depth.unwrap_or(1));
            return Ok(serde_json::Value::Array(entries));
        }
        if action == "search" {
            let needle = query.unwrap_or_default().trim().to_lowercase();
            if needle.is_empty() {
                return Err("Missing search query".into());
            }
            if needle.chars().count() > 200 {
                return Err("Search query is too long".into());
            }
            let allowed: Vec<String> = extensions
                .unwrap_or_default()
                .into_iter()
                .map(|extension| extension.to_lowercase())
                .collect();
            if allowed.is_empty() {
                return Err("No readable file types declared".into());
            }
            let matches = search_workspace(&root_path, &target, &needle, &allowed);
            return Ok(serde_json::Value::Array(matches));
        }
        if fs::metadata(&target).is_ok_and(|metadata| metadata.len() > 32 * 1024 * 1024) {
            return Err("File exceeds 32 MiB".into());
        }
        let current = match fs::read_to_string(&target) {
            Ok(text) => Some(text),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
            Err(error) => return Err(error.to_string()),
        };
        let checksum = current
            .as_ref()
            .map(|text| format!("{:x}", Sha256::digest(text.as_bytes())));
        if action == "read" {
            return Ok(serde_json::json!({"content": current, "checksum": checksum}));
        }
        if !["write", "delete"].contains(&action.as_str()) {
            return Err("Unknown workspace operation".into());
        }
        if checksum != expected_hash {
            return Err("File changed on disk; reload before applying the operation".into());
        }
        if let Some(text) = &current {
            crate::capture_history(&app, &history_file_path(&target), text, true, None)?;
        }
        if action == "delete" {
            if current.is_some() {
                fs::remove_file(&target).map_err(|e| e.to_string())?;
            }
        } else {
            let text = content.ok_or("Missing file content")?;
            if text.len() > 32 * 1024 * 1024 {
                return Err("File exceeds 32 MiB".into());
            }
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            // Check newly created parents again before the atomic replacement.
            let target = resolve_path(Path::new(&root), &path)?;
            crate::atomic_write(&target, text.as_bytes())?;
        }
        Ok(serde_json::json!(true))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn local_service_addresses_bypass_external_proxy() {
        for address in [
            "http://localhost:4340",
            "http://127.0.0.1:4340",
            "http://192.168.1.2:8787",
            "http://10.0.0.2",
            "http://[::1]",
            "http://[fd00::1]",
        ] {
            assert!(is_local_service(&reqwest::Url::parse(address).unwrap()));
        }
        assert!(!is_local_service(
            &reqwest::Url::parse("https://example.com").unwrap()
        ));
    }
    #[test]
    fn workspace_paths_reject_escape_and_allow_new_descendants() {
        let directory = tempfile::tempdir().unwrap();
        assert!(resolve_path(directory.path(), "../outside").is_err());
        assert!(resolve_path(directory.path(), "/outside").is_err());
        assert!(resolve_path(directory.path(), "folder/file.md")
            .unwrap()
            .starts_with(directory.path().canonicalize().unwrap()));
    }
    #[test]
    fn history_paths_match_editor_tab_strings() {
        assert_eq!(
            history_file_path(Path::new(r"\\?\C:\docs\a.md")),
            r"C:\docs\a.md"
        );
        assert_eq!(
            history_file_path(Path::new(r"\\?\UNC\srv\share\a.md")),
            r"\\srv\share\a.md"
        );
        assert_eq!(
            history_file_path(Path::new("folder/a.md")),
            "folder/a.md"
        );
    }
    #[cfg(unix)]
    #[test]
    fn workspace_paths_reject_symlinks() {
        let directory = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(outside.path(), directory.path().join("link")).unwrap();
        assert!(resolve_path(directory.path(), "link/file.md").is_err());
    }
    #[test]
    fn workspace_list_walks_depth_and_reports_relative_paths() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path().canonicalize().unwrap();
        std::fs::create_dir_all(root.join("notes/deep")).unwrap();
        std::fs::write(root.join("a.md"), "a").unwrap();
        std::fs::write(root.join("notes/b.md"), "b").unwrap();
        std::fs::write(root.join("notes/deep/c.md"), "c").unwrap();
        std::fs::write(root.join(".hidden.md"), "hidden").unwrap();
        let shallow = list_workspace(&root, &root, 1);
        let shallow_paths: Vec<_> = shallow.iter().map(|entry| entry["path"].clone()).collect();
        assert!(shallow_paths.contains(&serde_json::json!("a.md")));
        assert!(shallow_paths.contains(&serde_json::json!("notes")));
        assert!(!shallow_paths.contains(&serde_json::json!("notes/b.md")));
        assert!(!shallow_paths.contains(&serde_json::json!(".hidden.md")));
        let deep = list_workspace(&root, &root, 3);
        let deep_paths: Vec<_> = deep.iter().map(|entry| entry["path"].clone()).collect();
        assert!(deep_paths.contains(&serde_json::json!("notes/b.md")));
        assert!(deep_paths.contains(&serde_json::json!("notes/deep/c.md")));
    }
    #[test]
    fn workspace_search_filters_extensions_and_reports_lines() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path().canonicalize().unwrap();
        std::fs::create_dir_all(root.join("notes")).unwrap();
        std::fs::write(root.join("notes/a.md"), "first\nfind me here\n").unwrap();
        std::fs::write(root.join("notes/b.txt"), "find me too").unwrap();
        std::fs::write(root.join("notes/c.log"), "find me never").unwrap();
        let allowed = vec!["md".to_string()];
        let matches = search_workspace(&root, &root, "find me", &allowed);
        assert_eq!(matches.len(), 1);
        assert_eq!(matches[0]["path"], "notes/a.md");
        assert_eq!(matches[0]["line"], 2);
        assert_eq!(matches[0]["preview"], "find me here");
        assert!(search_workspace(&root, &root, "find me never", &allowed).is_empty());
    }
}
