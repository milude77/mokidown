export const PLUGIN_VIEW_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' blob:",
  "style-src 'unsafe-inline'",
  'img-src data: blob: https: http:',
  'font-src data:',
  "connect-src 'none'",
].join('; ');

export const PLUGIN_VIEW_BRIDGE_SCRIPT = `<script>(function(){const l=new Set();window.addEventListener('message',function(e){if(e.source!==parent||!e.data||typeof e.data!=='object')return;if(e.data.type==='mokidown:view-theme')document.documentElement.dataset.theme=e.data.theme||'light';if(e.data.type==='mokidown:view-init'&&e.data.theme)document.documentElement.dataset.theme=e.data.theme;l.forEach(function(fn){try{fn(e.data)}catch(err){console.error(err)}});});window.mokidownView={postMessage:function(payload){parent.postMessage({type:'mokidown:view-message',payload:payload},'*');},onMessage:function(fn){l.add(fn);return function(){l.delete(fn);};}};var notify=function(){parent.postMessage({type:'mokidown:view-ready'},'*');};if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',notify,{once:true});else notify();})();</script>`;

export function buildPluginViewDocument(html, theme) {
  const source = String(html || '');
  const meta = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${PLUGIN_VIEW_CSP}">`;
  const injection = `${meta}${PLUGIN_VIEW_BRIDGE_SCRIPT}`;
  if (/<head[^>]*>/i.test(source)) {
    return source.replace(/<head([^>]*)>/i, `<head$1>${injection}`);
  }
  if (/<html[^>]*>/i.test(source)) {
    return source.replace(/<html([^>]*)>/i, `<html$1 data-theme="${theme}"><head>${injection}</head>`);
  }
  return `<!doctype html><html data-theme="${theme}"><head>${injection}</head><body>${source}</body></html>`;
}
