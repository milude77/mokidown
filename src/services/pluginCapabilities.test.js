import { afterEach, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { createExtensionBridge } from './extensionBridge';
import { createPluginClient } from '../../plugins/sdk/index.mjs';
import { invoke } from '@tauri-apps/api/core';
import useEditorStore from '@store/useEditorStore';
import useThemeStore from '@store/useThemeStore';
import usePluginContributions from '@store/usePluginContributions';
import usePluginPanelStore from '@store/usePluginPanelStore';
import { registerPanelView } from '@utils/pluginPanelBus';
const mocks=vi.hoisted(()=>({values:new Map(),save:vi.fn(),notify:vi.fn()}));
vi.mock('@tauri-apps/api/core',()=>({invoke:vi.fn(),Channel:class{constructor(){this.onmessage=null;}send(event){this.onmessage?.(event);}}}));
vi.mock('@tauri-apps/plugin-store',()=>({load:async()=>({get:key=>mocks.values.get(key),set:(key,value)=>mocks.values.set(key,value),keys:async()=>[...mocks.values.keys()],delete:async key=>mocks.values.delete(key),save:mocks.save})}));
vi.mock('@store/useNotificationStore',()=>({default:{getState:()=>({notify:mocks.notify})}}));
const cleanups=[];
afterEach(()=>{cleanups.splice(0).forEach(stop=>stop());useEditorStore.setState({tabs:[],activeTabId:null});usePluginContributions.getState().clearPlugin('test.capabilities');mocks.values.clear();vi.clearAllMocks();vi.unstubAllGlobals();});
function bridge(permissions=[]){vi.stubGlobal('crypto',webcrypto);const port={start:vi.fn(),close:vi.fn(),postMessage:vi.fn()};let id=0;const instance=createExtensionBridge({package:{id:'test.capabilities',name:'Capabilities',format:'mokidown-extension-v2',permissions,configuration:{fields:[{key:'label',type:'text',default:'Reader'},{key:'credential',type:'secret'},{key:'workspace',type:'directory'}]}},settings:{label:'Custom',credential:'hidden',workspace:'/private/notes'}},port);cleanups.push(instance.dispose);return {port,stop:instance.dispose,request:async(method,args={})=>{const requestId=++id;port.onmessage({data:{id:requestId,method,args}});await vi.waitFor(()=>expect(port.postMessage.mock.calls.some(([message])=>message.id===requestId)).toBe(true));return port.postMessage.mock.calls.find(([message])=>message.id===requestId)[0];}};}
it('discovers only granted capabilities and never returns secrets in public configuration',async()=>{const f=bridge(['editor.read']);const context=(await f.request('context')).value;expect(context.sdkVersion).toBe('1.8.0');expect(context.capabilities).toContain('editor.selection');expect(context.capabilities).not.toContain('editor.edit');expect(context).not.toHaveProperty('credential');expect((await f.request('configuration.get')).value).toEqual({label:'Custom'});expect(await f.request('editor.focusDocument',{documentId:'x'})).toMatchObject({code:'PERMISSION_DENIED'});});
it('persists storage deletion and lists only valid plugin keys',async()=>{mocks.values.set('bad:key','invalid');const f=bridge(['storage']);await f.request('storage.set',{key:'good.key',value:42});expect((await f.request('storage.keys')).value).toEqual(['good.key']);expect((await f.request('storage.delete',{key:'good.key'})).value).toBe(true);expect((await f.request('storage.get',{key:'good.key'})).value).toBeUndefined();expect(mocks.save).toHaveBeenCalledTimes(2);});
it('delivers theme changes only until disposal and enforces UI permissions',async()=>{const f=bridge();const previous=useThemeStore.getState().theme;useThemeStore.getState().setTheme(previous==='dark'?'light':'dark');expect(f.port.postMessage).toHaveBeenCalledWith(expect.objectContaining({type:'event',name:'themeChanged'}));expect(await f.request('fileBadge.add',{id:'test.badge',svg:'<svg></svg>'})).toMatchObject({code:'PERMISSION_DENIED'});expect(await f.request('versions.set',{path:'a.md'})).toMatchObject({code:'PERMISSION_DENIED'});f.stop();f.port.postMessage.mockClear();useThemeStore.getState().setTheme(previous);expect(f.port.postMessage).not.toHaveBeenCalled();});
it('gates and limits host notifications without exposing global settings',async()=>{const denied=bridge();expect(await denied.request('notifications.show',{message:'Hello'})).toMatchObject({code:'PERMISSION_DENIED'});const f=bridge(['ui.notifications']);for(let i=0;i<8;i++)expect((await f.request('notifications.show',{message:'Hello',duration:0,tone:'success'})).value).toBe(true);expect(await f.request('notifications.show',{message:'Again'})).toMatchObject({code:'RATE_LIMITED'});expect(mocks.notify).toHaveBeenLastCalledWith('success','Capabilities','Hello',4000);});

it('registers and clears custom languages, custom editors, and clipboard permissions',async()=>{
  const denied=bridge();
  expect(await denied.request('language.register',{id:'demo',extensions:['demo']})).toMatchObject({code:'PERMISSION_DENIED'});
  expect(await denied.request('customEditor.register',{id:'demo.view',extensions:['demo'],html:'<p>ok</p>'})).toMatchObject({code:'PERMISSION_DENIED'});
  expect(await denied.request('clipboard.writeText',{text:'hi'})).toMatchObject({code:'PERMISSION_DENIED'});

  const writeText=vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator',{clipboard:{writeText}});
  const f=bridge(['languages','ui.customEditors','clipboard.write','editor.read']);
  expect((await f.request('language.register',{
    id:'demo',
    extensions:['.demo'],
    monarch:{tokenizer:{root:[[{__regex:'^#.*$',flags:''},'comment']]}},
    tokenRules:[{token:'comment',lightForeground:'#112233',darkForeground:'#aabbcc'}],
  })).value).toBe(true);
  expect(usePluginContributions.getState().languages).toHaveLength(1);
  expect(usePluginContributions.getState().languages[0].extensions).toEqual(['demo']);

  expect((await f.request('customEditor.register', {
    id: 'demo.view', extensions: ['demo'], kind: 'ui', newFileMode: 'edit', defaultMode: 'preview',
  })).value).toBe(true);
  expect(usePluginContributions.getState().customEditors).toMatchObject([
    { id: 'demo.view', newFileMode: 'edit', defaultMode: 'preview' },
  ]);
  expect((await f.request('customEditor.setViewModel',{viewId:'demo.view',documentId:'doc-1',viewModel:{blocks:[{type:'header',title:'Demo'}]}})).value).toBe(true);
  expect(usePluginContributions.getState().customEditorModels['test.capabilities:demo.view:doc-1']).toEqual({blocks:[{type:'header',title:'Demo'}]});

  expect((await f.request('clipboard.writeText',{text:'sample command'})).value).toBe(true);
  expect(writeText).toHaveBeenCalledWith('sample command');

  const asset=await f.request('editor.readImageAsset',{documentId:'x',src:'https://example.com/a.png'});
  expect(asset.value).toEqual({dataUrl:'https://example.com/a.png',resolvedPath:'https://example.com/a.png'});

  expect((await f.request('language.unregister',{id:'demo'})).value).toBe(true);
  expect(usePluginContributions.getState().languages).toEqual([]);
  expect((await f.request('customEditor.unregister',{id:'demo.view'})).value).toBe(true);
  expect(usePluginContributions.getState().customEditors).toEqual([]);
});

it('registers right-side panels with gated messaging, reveal and toggle',async()=>{
  const denied=bridge();
  expect(await denied.request('panel.register',{id:'agent.chat',html:'<p>hi</p>'})).toMatchObject({code:'PERMISSION_DENIED'});
  expect(await denied.request('panel.toggle',{panelId:'agent.chat'})).toMatchObject({code:'PERMISSION_DENIED'});
  const f=bridge(['ui.panels']);
  expect((await f.request('panel.register',{id:'bad id',html:'<p>x</p>'})).error).toBe('Invalid panel id');
  expect((await f.request('panel.register',{id:'agent.chat',title:'AI',html:'<p>hi</p>'})).value).toBe(true);
  expect((await f.request('panel.register',{id:'agent.chat',title:'AI 帮助',html:'<p>hi</p>'})).value).toBe(true);
  expect(usePluginContributions.getState().panels).toHaveLength(1);
  expect(usePluginContributions.getState().panels[0]).toMatchObject({pluginId:'test.capabilities',id:'agent.chat',title:'AI 帮助'});
  const postMessage=vi.fn();
  cleanups.push(registerPanelView({pluginId:'test.capabilities',panelId:'agent.chat',postMessage}));
  expect((await f.request('panel.postMessage',{panelId:'agent.chat',payload:{text:'hello'}})).value).toBe(true);
  expect(postMessage).toHaveBeenCalledWith({text:'hello'});
  expect((await f.request('panel.reveal',{panelId:'agent.chat'})).value).toBe(true);
  expect(usePluginPanelStore.getState()).toMatchObject({open:true,selectedKey:'test.capabilities:agent.chat'});
  expect((await f.request('panel.toggle',{panelId:'agent.chat'})).value).toBe(true);
  expect(usePluginPanelStore.getState().open).toBe(false);
  expect((await f.request('panel.toggle',{panelId:'agent.chat'})).value).toBe(true);
  expect(usePluginPanelStore.getState()).toMatchObject({open:true,selectedKey:'test.capabilities:agent.chat'});
  usePluginPanelStore.setState({open:true,selectedKey:'test.capabilities:other'});
  expect((await f.request('panel.toggle',{panelId:'agent.chat'})).value).toBe(true);
  expect(usePluginPanelStore.getState()).toMatchObject({open:true,selectedKey:'test.capabilities:agent.chat'});
  usePluginPanelStore.setState({open:false,selectedKey:null});
  expect((await f.request('panel.reveal',{panelId:'missing'})).error).toBe('Unknown panel');
  expect((await f.request('panel.unregister',{id:'agent.chat'})).value).toBe(true);
  expect(usePluginContributions.getState().panels).toEqual([]);
});

it('streams service responses as events and finishing with done',async()=>{
  vi.mocked(invoke).mockReset();
  vi.stubGlobal('crypto',webcrypto);
  const port={start:vi.fn(),close:vi.fn(),postMessage:vi.fn()};
  const instance=createExtensionBridge({package:{id:'test.capabilities',name:'Capabilities',format:'mokidown-extension-v2',permissions:['network']},settings:{endpoint:'https://example.com/v1'}},port);
  cleanups.push(instance.dispose);
  vi.mocked(invoke).mockImplementation(async(command,args)=>{
    if(command==='extension_http_stream'){
      queueMicrotask(()=>{
        args.events.send({kind:'status',status:200});
        args.events.send({kind:'chunk',text:'hel'});
        args.events.send({kind:'chunk',text:'lo'});
      });
      return undefined;
    }
    if(command==='extension_cancel_request') return undefined;
    throw new Error(`unexpected command ${command}`);
  });
  port.onmessage({data:{id:1,method:'net.stream',args:{path:'/chat/completions',streamId:'stream-test-1',method:'POST',body:{model:'m'}}}});
  await vi.waitFor(()=>expect(port.postMessage.mock.calls.some(([message])=>message.id===1)).toBe(true));
  expect(port.postMessage.mock.calls.find(([message])=>message.id===1)[0].value).toEqual({streamId:'stream-test-1'});
  await vi.waitFor(()=>expect(port.postMessage.mock.calls.some(([message])=>message.type==='event'&&message.payload?.type==='done')).toBe(true));
  const events=port.postMessage.mock.calls.filter(([message])=>message.type==='event'&&message.name==='netStream').map(([message])=>message.payload);
  expect(events).toEqual([
    {streamId:'stream-test-1',type:'status',status:200},
    {streamId:'stream-test-1',type:'chunk',text:'hel'},
    {streamId:'stream-test-1',type:'chunk',text:'lo'},
    {streamId:'stream-test-1',type:'done'},
  ]);
  expect(invoke).toHaveBeenCalledWith('extension_http_stream',expect.objectContaining({url:'https://example.com/v1/chat/completions',credentialId:'test.capabilities',requestId:expect.any(String)}));
});

it('toggles the panel through a status bar command over the real SDK channel',async()=>{
  vi.stubGlobal('crypto',webcrypto);
  const link=()=>{const state={listeners:new Set()};return{peer:null,onmessage:null,start(){},close(){},addEventListener(type,handler){if(type==='message')state.listeners.add(handler);},removeEventListener(type,handler){state.listeners.delete(handler);},postMessage(data){const cloned=JSON.parse(JSON.stringify(data));setTimeout(()=>{const event={data:cloned};this.peer.onmessage?.(event);for(const listener of this.peer.listeners)listener(event);},0);},listeners:state.listeners};};
  const hostPort=link(),pluginPort=link();
  hostPort.peer=pluginPort;pluginPort.peer=hostPort;
  const client=createPluginClient(pluginPort);
  const instance=createExtensionBridge({package:{id:'test.capabilities',name:'Capabilities',format:'mokidown-extension-v2',permissions:['commands','ui.panels']},settings:{}},hostPort);
  cleanups.push(()=>{client.dispose();instance.dispose();});
  await client.panels.register({id:'agent.chat',title:'Moki Agent',html:'<p>hi</p>'});
  await client.commands.register('agent.open','toggle',()=>client.panels.toggle('agent.chat'));
  expect(usePluginPanelStore.getState().open).toBe(false);
  instance.send({type:'command',id:'agent.open'});
  await vi.waitFor(()=>expect(usePluginPanelStore.getState()).toMatchObject({open:true,selectedKey:'test.capabilities:agent.chat'}));
  instance.send({type:'command',id:'agent.open'});
  await vi.waitFor(()=>expect(usePluginPanelStore.getState().open).toBe(false));
  instance.send({type:'command',id:'agent.open'});
  await vi.waitFor(()=>expect(usePluginPanelStore.getState().open).toBe(true));
});
