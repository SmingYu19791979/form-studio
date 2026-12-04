import * as T from './assets/three.js';
import {frameBounds} from './camera-framing.js';
import {studioConfig,projectDatabase} from './studio-config.js';
import {propCatalog,createStageProp,setPropColor,setPropDimension} from './stage-props.js';
import {groundMaterials,groundPreset,createGroundController,surfaceDefaults,migrateSurfaceSettings} from './ground-materials.js';
import {sceneThemes,getSceneTheme,loadThemeFont,createThemeDecorations,replaceThemeDecorations,themeSettings,scaleProportionally} from './scene-themes.js';
import {OrbitControls} from './assets/addons/OrbitControls.js';
import {TransformControls} from './assets/addons/TransformControls.js';
import {GLTFLoader} from './assets/addons/GLTFLoader.js';
import {OBJLoader} from './assets/addons/OBJLoader.js';
import {clone as cloneSkeleton} from './assets/addons/SkeletonUtils.js';
import {createLaneige} from './laneige.js';
import {initPhotoFlow,fileData} from './photo-flow.js';
import {products} from './product-catalog.js';
import {createDirectProduct} from './product-import.js';
import {initProductIntake} from './product-intake.js';
import {migrateGeneratedMaterials} from './generated-model.js';
import {resumeGeneration,acknowledgeGeneration,onGenerationRetry} from './modeling-client.js';
import {capacityLabel} from './product-specs.js';
import {createSizedModel,migrateProductSize,setPhysicalDimension,resetPhysicalDimension,productProfile,MM_PER_UNIT} from './product-scale.js';
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)],stage=$('#stage');
const requestProductInfo=initProductIntake();

// Responsive UI state is kept separate from the serialized scene.
const libraryNarrow=matchMedia('(max-width: 900px)'), inspectorNarrow=matchMedia('(max-width: 700px)');
const shellPanels={
 library:{media:libraryNarrow,toggle:$('#toggle-library'),panel:$('#scene-sidebar')},
 inspector:{media:inspectorNarrow,toggle:$('#toggle-inspector'),panel:$('#inspector-sidebar')}
};
const canvasActions=$('#canvas-actions'), canvasActionSummary=canvasActions.querySelector('summary');
function panelOpen(name){
 return document.body.hasAttribute('data-'+name+'-open');
}
function setPanelOpen(name,open,{focus=false}={}){
 const {media,toggle,panel}=shellPanels[name];
 if(open&&!media.matches)return;
 const other=name==='library'?'inspector':'library';
 if(open&&panelOpen(other))setPanelOpen(other,false);
 document.body.toggleAttribute('data-'+name+'-open',open);
 toggle.setAttribute('aria-expanded',String(open));
 if(open&&focus){
   const first=panel.querySelector(name==='inspector'?'.tabs button.active':'#upload');
   first?.focus({preventScroll:true});
 }else if(!open&&focus&&media.matches)toggle.focus({preventScroll:true});
}
for(const [name,{media,toggle}] of Object.entries(shellPanels)){
 toggle.addEventListener('click',()=>setPanelOpen(name,!panelOpen(name),{focus:true}));
 media.addEventListener('change',()=>setPanelOpen(name,false));
}
function closeCanvasActions(restoreFocus=false){
 if(!canvasActions.open)return;
 canvasActions.open=false;
 if(restoreFocus)canvasActionSummary.focus();
}
canvasActions.addEventListener('click',event=>{
 if(event.target.closest('.canvas-action-menu button'))closeCanvasActions(false);
});
$('#quick-add').addEventListener('change',()=>closeCanvasActions(true));
document.addEventListener('pointerdown',event=>{
 if(!canvasActions.contains(event.target))closeCanvasActions(false);
 for(const [name,{toggle,panel}] of Object.entries(shellPanels)){
   if(panelOpen(name)&&!toggle.contains(event.target)&&!panel.contains(event.target))setPanelOpen(name,false);
 }
});
document.addEventListener('keydown',event=>{
 if(event.key!=='Escape'||$('dialog[open]'))return;
 if(canvasActions.open){closeCanvasActions(true);event.preventDefault();return;}
 for(const name of Object.keys(shellPanels)){
   if(panelOpen(name)){setPanelOpen(name,false,{focus:true});event.preventDefault();return;}
 }
});
function revealInspectorSection(tab,section){
 document.querySelector('[data-tab='+tab+']').click();
 setPanelOpen('inspector',true,{focus:true});
 if(section)requestAnimationFrame(()=>document.getElementById(section).scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'}));
}

const scene=new T.Scene(),objects=new T.Group();scene.add(objects);scene.background=new T.Color('#e8e2d7');
const renderer=new T.WebGLRenderer({antialias:true,alpha:true,preserveDrawingBuffer:true});renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.outputColorSpace=T.SRGBColorSpace;renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=1.1;renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFSoftShadowMap;stage.append(renderer.domElement);
let camera=new T.PerspectiveCamera(38,1,.05,3000);camera.setFocalLength(50);camera.position.set(-5,4.5,9);
let controls,gizmo,selected=null,currentTool='orbit',restoring=false,saveTimer,history=[],historyIndex=-1,cameraQuiet=false;let jarTemplate;let sceneTheme={id:null,baseline:null};
const key=new T.DirectionalLight('#fff5e5',3),fill=new T.DirectionalLight('#f3f7ff',1),ambient=new T.HemisphereLight('#fff8eb','#706557',.65);key.castShadow=true;key.shadow.mapSize.set(2048,2048);Object.assign(key.shadow.camera,{left:-18,right:18,top:18,bottom:-18,near:.1,far:65});key.shadow.bias=-.00012;key.shadow.normalBias=.006;scene.add(key,key.target,fill,ambient);fill.position.set(5,4,-3);
const envCanvas=document.createElement('canvas');envCanvas.width=2048;envCanvas.height=1024;const ec=envCanvas.getContext('2d');ec.fillStyle='#8b8174';ec.fillRect(0,0,2048,1024);
for(const [x,w]of [[300,450],[1700,350]]){const gr=ec.createLinearGradient(x-w/2,0,x+w/2,0);gr.addColorStop(0,'#8b8174');gr.addColorStop(.22,'#fff8ed');gr.addColorStop(.78,'#fff8ed');gr.addColorStop(1,'#8b8174');ec.fillStyle=gr;ec.fillRect(x-w/2,0,w,1024)}const et=new T.CanvasTexture(envCanvas);et.colorSpace=T.SRGBColorSpace;et.mapping=T.EquirectangularReflectionMapping;const pm=new T.PMREMGenerator(renderer);scene.environment=pm.fromEquirectangular(et).texture;pm.dispose();et.dispose();
const floor=new T.Mesh(new T.PlaneGeometry(2000,2000),new T.MeshStandardMaterial({color:'#e8e2d7',roughness:.95}));floor.rotation.x=-Math.PI/2;floor.position.y=-.003;floor.receiveShadow=true;scene.add(floor);const grid=new T.GridHelper(30,30,0x9d9c8c,0xb5b3a3);grid.position.y=.001;grid.material.transparent=true;grid.material.opacity=.35;grid.visible=false;scene.add(grid);
const groundSurface=createGroundController(floor,{anisotropy:Math.min(8,renderer.capabilities.getMaxAnisotropy()),onStatus:status=>{const el=$('#surface-status');el.textContent={loading:'正在载入材质…',ready:'材质已就绪',error:'纹理未载入，请刷新后重试'}[status];el.dataset.state=status}});
const showPhotoFlow=initPhotoFlow(envCanvas);
const box=new T.BoxHelper(new T.Object3D(),0xb49964);box.visible=false;scene.add(box);
const settingIds=['key-power','key-angle','key-height','key-color','fill-power','environment','softness','exposure','background','floor-color','floor-material','floor-texture-scale','floor-texture-rotation','floor-roughness','floor-relief','floor-visible','grid-visible','projection','lens','transparent','export-size','light-preset'];
function say(text){$('#status').textContent=text}
function cloneTree(root){const copy=cloneSkeleton(root),materials=new Map();copy.traverse(n=>{if(n.material){const cp=m=>{if(!materials.has(m))materials.set(m,m.clone());return materials.get(m)};n.material=Array.isArray(n.material)?n.material.map(cp):cp(n.material)}});return copy}
function items(){return objects.children}
function setupControls(target=new T.Vector3(0,1.3,0)){
 if(controls)controls.dispose();if(gizmo){gizmo.detach();scene.remove(gizmo);gizmo.dispose()}
 controls=new OrbitControls(camera,renderer.domElement);controls.target.copy(target);controls.enableDamping=true;controls.dampingFactor=.08;controls.minDistance=.4;controls.maxDistance=1000;controls.maxPolarAngle=Math.PI*.98;
 controls.mouseButtons.LEFT=currentTool==='orbit'?T.MOUSE.ROTATE:null;controls.touches.ONE=currentTool==='orbit'?T.TOUCH.ROTATE:null;
 controls.addEventListener('change',()=>{syncCamera();if(!restoring&&!cameraQuiet)scheduleSave()});controls.addEventListener('end',()=>{if(!restoring)record()});
 gizmo=new TransformControls(camera,renderer.domElement);gizmo.setSize(.8);gizmo.setSpace('world');scene.add(gizmo);gizmo.addEventListener('dragging-changed',e=>controls.enabled=!e.value);gizmo.addEventListener('objectChange',()=>{syncObject();box.update()});gizmo.addEventListener('mouseUp',()=>{record();scheduleSave()});
 if(selected&&currentTool!=='orbit'){gizmo.setMode(currentTool);gizmo.attach(selected)}controls.update();
}
setupControls();
function setTool(tool){currentTool=tool;$$('[data-tool]').forEach(b=>{b.classList.toggle('active',b.dataset.tool===tool);b.setAttribute('aria-pressed',String(b.dataset.tool===tool))});controls.mouseButtons.LEFT=tool==='orbit'?T.MOUSE.ROTATE:null;controls.touches.ONE=tool==='orbit'?T.TOUCH.ROTATE:null;gizmo.detach();if(selected&&tool!=='orbit'){gizmo.setMode(tool);gizmo.attach(selected)}box.visible=!!selected&&tool!=='orbit';say({orbit:'拖动观察 · 右键平移 · 滚轮缩放',translate:'拖动彩色坐标轴精确移动；拖动产品可在画面中自由摆放',rotate:'拖动彩色圆环旋转；拖动产品可自由旋转',scale:'拖动坐标轴或中央方块缩放'}[tool])}
function objectList(){const list=$('#object-list'),sel=$('#selected-product');list.replaceChildren();sel.replaceChildren();items().forEach((o,i)=>{const option=document.createElement('option');option.value=o.userData.uid;option.textContent=o.name||'产品 '+(i+1);sel.append(option);const row=document.createElement('div');row.className='object-row'+(o===selected?' active':'')+(!o.visible?' hidden-object':'');const pick=document.createElement('button');pick.textContent=option.textContent;pick.onclick=()=>select(o);const eye=document.createElement('button');eye.textContent=o.visible?'◉':'○';eye.setAttribute('aria-label',(o.visible?'隐藏 ':'显示 ')+option.textContent);eye.onclick=()=>{o.visible=!o.visible;if(!o.visible&&o===selected)gizmo.detach();if(o.visible&&o===selected)setTool(currentTool);objectList();record();scheduleSave()};row.append(pick,eye);list.append(row)});$('#object-count').textContent=items().length;sel.value=selected?.userData.uid||'';$('#selected-label').textContent=selected?selected.name:'未选择对象'}
function select(object){selected=object;objectList();syncObject();gizmo.detach();box.visible=!!object&&currentTool!=='orbit';if(object){box.setFromObject(object);if(currentTool!=='orbit'&&object.visible){gizmo.setMode(currentTool);gizmo.attach(object)}}}
function materialList(object){const result=new Set();object?.traverse(n=>{if(n.material)for(const m of Array.isArray(n.material)?n.material:[n.material])if(m.isMeshStandardMaterial)result.add(m)});return [...result]}
function syncObject(){const o=selected;syncPhysical(o);syncProp(o);$('#edit-photo').hidden=!(o?.userData.photoSource||o?.userData.generatedRecipe||o?.userData.kind?.includes('参考还原三维模型'));const ids=['object-name','object-scale','pos-x','pos-y','pos-z','rot-x','rot-y','rot-z','ground','upright','duplicate','remove'];for(const id of ids)$('#'+id).disabled=!o;if(!o){$('#roughness').disabled=$('#metalness').disabled=true;$('#object-name').value='';$('#object-type').textContent='载入或添加一个产品开始布景';$('#selected-label').textContent='未选择对象';return}$('#object-name').value=o.name;$('#object-type').textContent=o.userData.kind||'三维模型';for(const a of ['x','y','z']){$('#pos-'+a).value=+o.position[a].toFixed(2);$('#rot-'+a).value=+T.MathUtils.radToDeg(o.rotation[a]).toFixed(1)}$('#object-scale').value=o.scale.x*100;$('#scale-value').textContent=(Math.abs(o.scale.x-o.scale.y)<.005&&Math.abs(o.scale.x-o.scale.z)<.005)?Math.round(o.scale.x*100)+'%':['x','y','z'].map(a=>Math.round(o.scale[a]*100)).join(' / ')+'%';const materials=materialList(o);for(const k of ['roughness','metalness']){$('#'+k).disabled=!materials.length;$('#'+k).value=materials[0]?.[k]??0;$('#'+k+'-value').textContent=materials.length?(materials[0][k]).toFixed(2):'—'}$('#selected-label').textContent=o.name}
function syncPhysical(object){const spec=object?.userData.physicalSize;$('#physical-panel').hidden=!spec;if(!spec)return;$('#physical-summary').textContent=capacityLabel(spec)+' · '+spec.quality;for(const a of ['x','y','z'])$('#physical-'+a).value=spec.baseMm[a].toFixed(1);$('#physical-effective').textContent='当前显示：'+['x','y','z'].map(a=>(spec.baseMm[a]*Math.abs(object.scale[a])).toFixed(1)).join(' × ')+' mm（宽 × 高 × 深）';$('#physical-basis').textContent=spec.source;$('#physical-source').hidden=!spec.url;$('#physical-source').href=spec.url||'#'}
function saveSizeChange(){if(selected.userData.photoConfig)selected.userData.photoConfig.physicalSize=structuredClone(selected.userData.physicalSize);syncObject();box.update();record();scheduleSave()}
for(const axis of ['x','y','z'])$('#physical-'+axis).onchange=e=>{if(!selected)return;try{setPhysicalDimension(selected,axis,+e.target.value);saveSizeChange();say('已按毫米尺寸等比标定；净含量 '+capacityLabel(selected.userData.physicalSize))}catch(err){say(err.message);syncPhysical(selected)}};
$('#physical-reset').onclick=()=>{if(selected){resetPhysicalDimension(selected);selected.scale.set(1,1,1);saveSizeChange();say('已恢复产品参考尺寸')}};
function normalized(model,calibration){if(model.userData.stageProp)return model;const profile=productProfile(model);if(profile){if(model.userData.physicalSize&&!calibration)return model;return createSizedModel(model,profile,calibration)}model.updateMatrixWorld(true);const bounds=new T.Box3().setFromObject(model);if(bounds.isEmpty())throw new Error('模型没有可显示的几何体');const size=bounds.getSize(new T.Vector3()),max=Math.max(size.x,size.y,size.z);if(!Number.isFinite(max)||max===0)throw new Error('模型尺寸无效');const inner=new T.Group();inner.add(model);inner.scale.setScalar(2.7/max);inner.updateMatrixWorld(true);const b=new T.Box3().setFromObject(inner),center=b.getCenter(new T.Vector3());inner.position.set(-center.x,-b.min.y,-center.z);const parent=new T.Group();parent.add(inner);return parent}
function prepare(object,name,kind){const root=normalized(object);root.name=name;root.userData={...root.userData,uid:crypto.randomUUID(),kind};root.traverse(n=>{if(n.isMesh){n.castShadow=!n.userData.noCastShadow;n.receiveShadow=true;if(n.material)for(const m of Array.isArray(n.material)?n.material:[n.material])if('envMapIntensity'in m)m.envMapIntensity=+$('#environment').value}});return root}
function add(object,name,kind,metadata={}){if(items().length>=30)throw new Error('当前最多支持 30 个场景对象');const root=prepare(object,name,kind);Object.assign(root.userData,metadata);const visible=items().filter(o=>o.visible);if(visible.length){const b=new T.Box3();visible.forEach(o=>b.expandByObject(o));root.position.x=b.max.x+1.8}objects.add(root);select(root);fit();record();scheduleSave();say('已添加 '+name);return root}
function fit(onlySelected=false){
 const visible=onlySelected&&selected?.visible?[selected]:items().filter(o=>o.visible);if(!visible.length)return;
 const bounds=new T.Box3();visible.forEach(o=>bounds.expandByObject(o));
 const direction=camera.position.clone().sub(controls.target).normalize();if(direction.lengthSq()===0)direction.set(-.4,.4,1).normalize();
 const framing=frameBounds(bounds,direction,camera.isPerspectiveCamera?camera.fov:38,stage.clientWidth/Math.max(1,stage.clientHeight));controls.target.copy(framing.center);
 if(camera.isPerspectiveCamera)camera.position.copy(framing.center).addScaledVector(direction,framing.distance);
 else{camera.zoom=framing.zoom;camera.position.copy(framing.center).addScaledVector(direction,Math.max(12,bounds.getSize(new T.Vector3()).length()*2));camera.updateProjectionMatrix()}
 controls.update();syncCamera();
}
function settings(){const s={};settingIds.forEach(id=>{const e=$('#'+id);s[id]=e.type==='checkbox'?e.checked:e.value});return s}
function cameraState(){return {position:camera.position.toArray(),target:controls.target.toArray(),zoom:camera.zoom}}
function applyLights(){const angle=T.MathUtils.degToRad(+$('#key-angle').value),height=T.MathUtils.degToRad(+$('#key-height').value);key.position.set(Math.sin(angle)*Math.cos(height)*12,Math.sin(height)*12,Math.cos(angle)*Math.cos(height)*12);key.target.position.set(0,1,0);key.intensity=+$('#key-power').value;key.color.set($('#key-color').value);fill.intensity=+$('#fill-power').value;key.shadow.radius=+$('#softness').value;renderer.toneMappingExposure=+$('#exposure').value;scene.background=new T.Color($('#background').value);const groundPreset=groundSurface.apply($('#floor-material').value,$('#floor-color').value,+$('#floor-texture-scale').value,{rotation:+$('#floor-texture-rotation').value,roughness:+$('#floor-roughness').value,relief:+$('#floor-relief').value,environment:+$('#environment').value});$('#floor-material-note').textContent=groundPreset.note;for(const id of ['floor-texture-scale','floor-texture-rotation','floor-relief'])$('#'+id).disabled=!groundPreset.maps;$('#floor-texture-rotation-value').textContent=$('#floor-texture-rotation').value+'°';$('#floor-roughness-value').textContent=(+$('#floor-roughness').value).toFixed(2);$('#floor-relief-value').textContent=(+$('#floor-relief').value).toFixed(1)+'×';$('#floor-texture-scale-value').textContent=$('#floor-texture-scale').value+' mm';$$('[data-floor-material]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.floorMaterial===groundPreset.id)));floor.visible=$('#floor-visible').checked;grid.visible=$('#grid-visible').checked;for(const m of materialList(objects))m.envMapIntensity=+$('#environment').value;for(const id of ['key-power','key-angle','key-height','fill-power','environment','softness','exposure'])$('#'+id+'-value').textContent=$('#'+id).value+(['key-angle','key-height'].includes(id)?'°':'')}
function switchProjection(kind){const target=controls.target.clone(),pos=camera.position.clone(),aspect=stage.clientWidth/Math.max(1,stage.clientHeight);const distance=pos.distanceTo(target);if(kind==='orthographic'){camera=new T.OrthographicCamera(-4*aspect,4*aspect,4,-4,.05,3000);camera.zoom=4/Math.max(1,distance*Math.tan(T.MathUtils.degToRad(38)/2))}else{camera=new T.PerspectiveCamera(38,aspect,.05,3000);camera.setFocalLength(+$('#lens').value)}camera.position.copy(pos);camera.lookAt(target);camera.updateProjectionMatrix();setupControls(target);resize();syncCamera()}
function syncCamera(){const direction=camera.position.clone().sub(controls.target),sph=new T.Spherical().setFromVector3(direction);const distanceValue=camera.isOrthographicCamera?8/camera.zoom:sph.radius;$('#camera-distance').value=distanceValue;$('#camera-distance-value').textContent=distanceValue.toFixed(1);document.querySelector('label[for="camera-distance"]').firstChild.textContent=camera.isOrthographicCamera?'视野范围 ':'观察距离 ';const az=T.MathUtils.radToDeg(sph.theta),el=90-T.MathUtils.radToDeg(sph.phi);$('#camera-azimuth').value=az;$('#camera-azimuth-value').textContent=Math.round(az)+'°';$('#camera-elevation').value=el;$('#camera-elevation-value').textContent=Math.round(el)+'°';$('#lens-value').textContent=$('#lens').value+' mm';$('#lens').disabled=camera.isOrthographicCamera;$('#view-label').textContent=camera.isOrthographicCamera?'正交相机 · 无透视缩小':'透视相机 · '+$('#lens').value+' mm'}
function applyCameraInputs(){const distance=camera.isOrthographicCamera?camera.position.distanceTo(controls.target):+$('#camera-distance').value;if(camera.isOrthographicCamera){camera.zoom=8/(+$('#camera-distance').value);camera.updateProjectionMatrix()}const sph=new T.Spherical(distance,T.MathUtils.degToRad(90-+$('#camera-elevation').value),T.MathUtils.degToRad(+$('#camera-azimuth').value));camera.position.copy(controls.target).add(new T.Vector3().setFromSpherical(sph));controls.update();syncCamera()}
function restoreSettings(values,cam){restoring=true;values={...surfaceDefaults(values?.['floor-material']),...values};for(const id of settingIds){if(values?.[id]!==undefined){const el=$('#'+id);if(el.type==='checkbox')el.checked=Boolean(values[id]);else el.value=values[id]}}applyLights();switchProjection($('#projection').value);if(cam&&cam.position?.length===3&&cam.target?.length===3&&[...cam.position,...cam.target,cam.zoom].every(Number.isFinite)){camera.position.fromArray(cam.position);controls.target.fromArray(cam.target);camera.zoom=cam.zoom;camera.updateProjectionMatrix();controls.update()}syncCamera();restoring=false}
function snapshot(){return {sceneTheme:structuredClone(sceneTheme),root:cloneTree(objects),settings:settings(),camera:cameraState(),selected:items().indexOf(selected)}}
function record(){if(restoring)return;history.splice(historyIndex+1);history.push(snapshot());if(history.length>20)history.shift();historyIndex=history.length-1;historyButtons()}
function historyButtons(){$('#undo').disabled=historyIndex<=0;$('#redo').disabled=historyIndex>=history.length-1}
function restoreHistory(index){if(index<0||index>=history.length)return;restoring=true;gizmo.detach();objects.clear();const snap=history[index],copy=cloneTree(snap.root);sceneTheme=structuredClone(snap.sceneTheme||{id:null,baseline:null});syncTheme();while(copy.children.length)objects.add(copy.children[0]);select(items()[snap.selected]||items()[0]||null);restoreSettings(snap.settings,snap.camera);historyIndex=index;historyButtons();restoring=false;scheduleSave();say('已恢复布景步骤')}
$('#undo').onclick=()=>restoreHistory(historyIndex-1);$('#redo').onclick=()=>restoreHistory(historyIndex+1);
let db;
function openDb(){return new Promise((resolve,reject)=>{const r=indexedDB.open(projectDatabase,1);r.onupgradeneeded=()=>r.result.createObjectStore('projects');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}
async function dbPut(value){await new Promise((resolve,reject)=>{const tx=db.transaction('projects','readwrite');tx.objectStore('projects').put(value,'last');tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error)});const response=await fetch('/api/project',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(value)});if(!response.ok)throw new Error('布景已保存在浏览器，但应用文件夹备份失败，请检查磁盘空间。')}
function data(){return {format:'form-product-studio',version:1,surfaceVersion:2,sceneTheme:structuredClone(sceneTheme),units:{mmPerUnit:MM_PER_UNIT},objects:objects.toJSON(),settings:settings(),camera:cameraState()}}
function scheduleSave(){if(restoring)return;$('#save-state').textContent='待保存…';clearTimeout(saveTimer);saveTimer=setTimeout(async()=>{try{if(!db)db=await openDb();await dbPut(data());$('#save-state').textContent='已自动保存 · 浏览器与应用文件夹'}catch{$('#save-state').textContent='请保存布景文件以保留工作'}},1000)}
async function loadData(d){if(d?.format!=='form-product-studio'||d.version!==1||!d.objects?.object)throw new Error('这不是受支持的布景文件');const images=d.objects.images||[];for(const image of images){const urls=Array.isArray(image.url)?image.url:[image.url];for(const url of urls)if(typeof url==='string'&&!url.startsWith('data:image/'))throw new Error('布景文件包含外部图片，请使用工作台保存的完整本地文件')}
const loaded=await new T.ObjectLoader().parseAsync(d.objects);if(loaded.children.length>30)throw new Error('布景对象超过 30 个');gizmo.detach();objects.clear();while(loaded.children.length)objects.add(loaded.children[0]);let migrated=0;for(const o of items()){o.userData.uid ||=crypto.randomUUID();if(migrateProductSize(o))migrated++;if(migrateGeneratedMaterials(o))migrated++}sceneTheme=structuredClone(d.sceneTheme||{id:null,baseline:null});syncTheme();select(items()[0]||null);restoreSettings(migrateSurfaceSettings(d.settings,d.surfaceVersion),d.camera);record();if(migrated)scheduleSave()}
function download(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
$('#save-project').onclick=()=>{try{download(new Blob([JSON.stringify(data())],{type:'application/json'}),'FORM-布景-'+new Date().toISOString().slice(0,10)+'.json');say('已导出完整布景文件，包含素材、灯光与相机')}catch(e){say('保存失败：'+e.message)}};
$('#open-project').onclick=()=>$('#project-file').click();$('#project-file').onchange=async e=>{const file=e.target.files[0];if(!file)return;await busy(async()=>{if(file.size>100*1024*1024)throw new Error('布景文件请控制在 100 MB 内');await loadData(JSON.parse(await file.text()));scheduleSave();say('已打开布景：'+file.name)});e.target.value=''};
async function busy(fn){$('#loading').hidden=false;try{await fn()}catch(e){console.error(e);say('操作未完成：'+e.message)}finally{$('#loading').hidden=true}}
function addCommonProp(id){const prop=propCatalog.find(p=>p.id===id);if(!prop)return;return busy(async()=>{add(createStageProp(id),prop.name,'布景道具 · '+prop.name);document.querySelector('[data-tab=object]').click();say('已添加 '+prop.name+'，可调整颜色、尺寸与摆放')});}
function useQuickLight(id){const control=$('#light-preset');control.value=id;control.dispatchEvent(new Event('change'));document.querySelector('[data-tab=light]').click();say('已应用'+({soft:'柔光',side:'侧光',rim:'轮廓光'}[id])+'布光，可继续调整方向、强度和颜色');}
$$('[data-common-prop]').forEach(b=>b.onclick=()=>addCommonProp(b.dataset.commonProp));
$$('[data-quick-light]').forEach(b=>b.onclick=()=>useQuickLight(b.dataset.quickLight));
$('#quick-light-panel').onclick=()=>revealInspectorSection('light');
function syncProp(object){const prop=object?.userData.stageProp;$('#prop-panel').hidden=!prop;if(!prop)return;$('#prop-color').value=prop.color;for(const axis of ['x','y','z'])$('#prop-size-'+axis).value=(prop.baseMm[axis]*Math.abs(object.scale[axis])).toFixed(1)}
for(const axis of ['x','y','z'])$('#prop-size-'+axis).onchange=e=>{if(!selected?.userData.stageProp)return;try{setPropDimension(selected,axis,+e.target.value);syncObject();box.update();record();scheduleSave()}catch(err){say(err.message);syncProp(selected)}};
$('#prop-color').oninput=e=>setPropColor(selected,e.target.value);$('#prop-color').onchange=()=>{record();scheduleSave()};
const propIcons={cube:'<path d="M4 9 16 3 28 9v14L16 29 4 23Z M4 9l12 6 12-6 M16 15v14"/>',rounded:'<rect x="5" y="5" width="22" height="22" rx="6"/><path d="m8 10 8 4 8-4 M16 14v10"/>',plinth:'<path d="m3 14 18-7 9 5v9l-18 7-9-5Z M3 14l9 5 18-7 M12 19v9"/>',cylinder:'<ellipse cx="16" cy="8" rx="11" ry="5"/><path d="M5 8v16c0 7 22 7 22 0V8"/>',sphere:'<circle cx="16" cy="16" r="12"/><ellipse cx="16" cy="16" rx="5" ry="12"/><path d="M4 16h24"/>',arch:'<path d="M5 28V14a11 11 0 0 1 22 0v14h-6V14a5 5 0 0 0-10 0v14Z"/>',steps:'<path d="M3 27V19h8v-8h8V3h10v24Z M11 19v8 M19 11v16"/>',ribbon:'<path d="M3 10c10-16 16 26 26 10 M3 17c10-16 16 26 26 10 M3 10v7 M29 20v7"/>',bow:'<path d="M15 14C-3-6 0 31 15 18 M17 14C35-6 32 31 17 18 M13 19l-5 9 8-4 7 4-4-9"/><rect x="13" y="12" width="6" height="8" rx="2"/>'};
for(const prop of propCatalog){const button=document.createElement('button');button.className='prop-card';button.dataset.prop=prop.id;button.title=prop.detail;button.innerHTML='<svg viewBox="0 0 32 32" aria-hidden="true">'+propIcons[prop.icon]+'</svg><span>'+prop.name+'</span>';button.onclick=()=>addCommonProp(prop.id);$('#prop-library').append(button)}
for(const preset of groundMaterials){const button=document.createElement('button');button.className='ground-swatch '+preset.id;button.dataset.floorMaterial=preset.id;button.setAttribute('aria-pressed','false');button.innerHTML='<span aria-hidden="true"></span>'+preset.name;button.onclick=()=>setSurface(preset.id);$('#ground-materials').append(button)}
$('#open-props').onclick=()=>revealInspectorSection('scene','props-section');$('#quick-add').onchange=e=>{const [kind,id]=e.target.value.split(':');if(kind==='prop')addCommonProp(id);if(kind==='light')useQuickLight(id);e.target.value=''};
let importQueue=Promise.resolve();
function importFiles(files){const run=()=>performImport(files);importQueue=importQueue.then(run,run);return importQueue}
async function commitGenerated(result){const id=result.metadata?.generationId;let root=id&&items().find(o=>o.userData.generationId===id);if(root)select(root);else root=add(result.model,result.name,result.kind,result.metadata);if(id){clearTimeout(saveTimer);if(!db)db=await openDb();await dbPut(data());$('#save-state').textContent='已自动保存 · 浏览器与应用文件夹';await acknowledgeGeneration(id)}return root}
async function resumePending(retry=false){try{const result=await resumeGeneration(say,retry);if(result){await commitGenerated(result);fit(true);say('新品已生成并保存，可自由摆放、旋转与调光')}}catch(e){say(e.message)}}
onGenerationRetry(()=>{const run=()=>resumePending(true);importQueue=importQueue.then(run,run)});
async function performImport(files){$('#import-notice').hidden=true;await busy(async()=>{let successes=0;const errors=[];for(const file of files){try{if(items().length>=30)throw new Error('场景最多30个对象，请先移除一个再添加');if(file.size>80*1024*1024)throw new Error('文件超过 80 MB');const ext=file.name.split('.').pop().toLowerCase();let model,kind='导入三维模型';if(ext==='glb'){const manager=new T.LoadingManager();manager.setURLModifier(url=>{if(url.startsWith('blob:')||url.startsWith('data:'))return url;throw new Error('GLB 需内嵌全部纹理，不支持外部资源')});const gltf=await new GLTFLoader(manager).parseAsync(await file.arrayBuffer(),'');model=gltf.scene;if(!model)throw new Error('未找到可显示场景')}else if(ext==='obj'){model=new OBJLoader().parse(await file.text());model.traverse(n=>{if(n.isMesh)n.material=new T.MeshStandardMaterial({color:'#c7c5ba',roughness:.5})});kind='OBJ 几何模型 · 默认材质'}else if(['png','jpg','jpeg','webp'].includes(ext)){$('#loading').hidden=true;const input=await requestProductInfo({source:await fileData(file),name:file.name});if(!input)continue;const result=await createDirectProduct(input.source,input.name,renderer,say,input.description);await commitGenerated(result);syncObject();fit(true);successes++;continue;}else throw new Error('支持 GLB、OBJ、PNG、JPG、WEBP');add(model,file.name.replace(/\.[^.]+$/,''),kind);successes++}catch(e){errors.push(file.name+'：'+e.message)}}if(errors.length){$('#import-notice-text').textContent=errors.join('；');$('#import-notice').hidden=false}say(errors.length?(successes?'已载入 '+successes+' 个产品。':'')+errors.join('；'):(successes?'已在场景中生成 '+successes+' 个产品，可直接摆放、旋转和调光':'未添加产品'))})}
async function addTextProduct(){const input=await requestProductInfo();if(!input)return;const run=()=>busy(async()=>{if(items().length>=30)throw new Error('场景最多30个对象，请先移除一个再添加');const result=await createDirectProduct(input.source,input.name,renderer,say,input.description);await commitGenerated(result);syncObject();fit(true);say('新品已生成并保存，可自由摆放、旋转与调光')});importQueue=importQueue.then(run,run);}
$('#text-product').onclick=$('#text-product-library').onclick=addTextProduct;
$('#import-notice-close').onclick=()=>$('#import-notice').hidden=true;
$('#asset-file').onchange=e=>{importFiles([...e.target.files]);e.target.value=''};const choose=()=>$('#asset-file').click();$('#upload').onclick=$('#upload-quick').onclick=choose;$('#help-button').onclick=()=>$('#help').showModal();$('#quick-guide-more').onclick=()=>$('#help').showModal();$('#close-help').onclick=()=>$('#help').close();$('#choose-file').onclick=()=>{$('#help').close();choose()};
let dragCounter=0;const wrap=$('.canvas-wrap');wrap.addEventListener('dragenter',e=>{if(e.dataTransfer?.types.includes('Files')){e.preventDefault();dragCounter++;$('.drop-hint').hidden=false}});wrap.addEventListener('dragover',e=>e.preventDefault());wrap.addEventListener('dragleave',()=>{if(--dragCounter<=0){dragCounter=0;$('.drop-hint').hidden=true}});wrap.addEventListener('drop',e=>{e.preventDefault();dragCounter=0;$('.drop-hint').hidden=true;importFiles([...e.dataTransfer.files])});
const inspectorTabs=$$('[data-tab]');
inspectorTabs.forEach(button=>{
 button.setAttribute('aria-pressed',String(button.classList.contains('active')));
 button.onclick=()=>{
   inspectorTabs.forEach(tab=>{tab.classList.toggle('active',tab===button);tab.setAttribute('aria-pressed',String(tab===button))});
   $$('[data-panel]').forEach(panel=>panel.hidden=panel.dataset.panel!==button.dataset.tab);
   $('#inspector-sidebar').scrollTop=0;
 };
});
$$('[data-tool]').forEach(b=>b.onclick=()=>setTool(b.dataset.tool));$('#selected-product').onchange=e=>select(items().find(o=>o.userData.uid===e.target.value));$('#object-name').oninput=e=>{if(selected){selected.name=e.target.value||'未命名产品';objectList()}};$('#object-name').onchange=()=>{record();scheduleSave()};
for(const axis of ['x','y','z'])for(const type of ['pos','rot']){const el=$('#'+type+'-'+axis);el.oninput=()=>{if(!selected||el.value===''||!Number.isFinite(+el.value))return;if(type==='pos')selected.position[axis]=T.MathUtils.clamp(+el.value,-100,100);else selected.rotation[axis]=T.MathUtils.degToRad(+el.value%360);box.update()};el.onchange=()=>{syncObject();record();scheduleSave()}}
$('#object-scale').oninput=e=>{if(selected){scaleProportionally(selected,+e.target.value/100);syncObject()}};$('#object-scale').onchange=()=>{record();scheduleSave()};
for(const key of ['roughness','metalness']){$('#'+key).oninput=e=>{materialList(selected).forEach(m=>m[key]=+e.target.value);$('#'+key+'-value').textContent=(+e.target.value).toFixed(2)};$('#'+key).onchange=()=>{record();scheduleSave()}}
$('#duplicate').onclick=()=>{if(!selected||items().length>=30)return;const original=selected;const count=Math.min(30-items().length,Math.max(1,Math.min(12,Math.floor(+$('#copy-count').value)||1)));let cp;for(let i=0;i<count;i++){cp=cloneTree(original);cp.name=original.name+' 副本 '+(i+1);cp.userData.uid=crypto.randomUUID();delete cp.userData.themeDecoration;cp.position.x+=(i+1)*1.8;objects.add(cp)}select(cp);fit();record();scheduleSave();say('已复制 '+count+' 份选中对象')};$('#remove').onclick=()=>{if(!selected)return;const index=items().indexOf(selected);gizmo.detach();objects.remove(selected);select(items()[Math.max(0,index-1)]||null);record();scheduleSave()};$('#ground').onclick=()=>{if(selected){selected.updateMatrixWorld(true);selected.position.y-=new T.Box3().setFromObject(selected).min.y;syncObject();record();scheduleSave()}};$('#upright').onclick=()=>{if(selected){selected.rotation.set(0,0,0);syncObject();record();scheduleSave()}};
for(const id of ['key-power','key-angle','key-height','key-color','fill-power','environment','softness','exposure','background','floor-color','floor-material','floor-texture-scale','floor-texture-rotation','floor-roughness','floor-relief','floor-visible','grid-visible']){$('#'+id).oninput=applyLights;$('#'+id).onchange=()=>{applyLights();record();scheduleSave()}}
$('#light-preset').onchange=e=>{const vals={soft:[3,-40,45,1,2,'#fff5e5'],side:[4,-75,25,.35,1,'#fff2dc'],rim:[5,155,35,.6,2,'#f5f6ff']}[e.target.value];['key-power','key-angle','key-height','fill-power','softness','key-color'].forEach((id,i)=>$('#'+id).value=vals[i]);applyLights();record();scheduleSave()};
$('#projection').onchange=e=>{switchProjection(e.target.value);record();scheduleSave()};$('#lens').oninput=e=>{if(camera.isPerspectiveCamera){camera.setFocalLength(+e.target.value);camera.updateProjectionMatrix();syncCamera()}};$('#lens').onchange=()=>{record();scheduleSave()};for(const id of ['camera-distance','camera-azimuth','camera-elevation']){$('#'+id).oninput=applyCameraInputs;$('#'+id).onchange=()=>{record();scheduleSave()}}$('#auto').onchange=e=>controls.autoRotate=e.target.checked;$('#camera-reset').onclick=()=>{camera.position.set(-5,4.5,9);controls.target.set(0,1.3,0);controls.update();fit();record();scheduleSave()};
$('#focus-selected').onclick=()=>{fit(true);record();scheduleSave()};$('#fit').onclick=$('#camera-fit').onclick=()=>{fit();record();scheduleSave()};$$('[data-view]').forEach(b=>b.onclick=()=>{const target=controls.target.clone(),distance=camera.position.distanceTo(target),dirs={front:[0,.03,1],side:[1,.03,0],top:[0,1,.001],iso:[-.55,.45,1]};camera.position.copy(target).addScaledVector(new T.Vector3(...dirs[b.dataset.view]).normalize(),distance);controls.update();record();scheduleSave()});
$('#arrange').onclick=()=>{const n=items().length,cols=Math.ceil(Math.sqrt(n));items().forEach((o,i)=>{o.position.set((i%cols-(cols-1)/2)*3.5,0,-Math.floor(i/cols)*3.5);o.rotation.set(0,0,0);o.updateMatrixWorld(true);o.position.y-=new T.Box3().setFromObject(o).min.y});syncObject();fit();record();scheduleSave()};
async function exportPng(){try{await groundSurface.ready()}catch(e){say(e.message);return}const size=+$('#export-size').value,old=renderer.getSize(new T.Vector2()),ratio=renderer.getPixelRatio(),bg=scene.background,floorVisible=floor.visible,gridVisible=grid.visible,boxVisible=box.visible,gizmoVisible=gizmo.visible;try{const aspect=old.x/old.y;renderer.setPixelRatio(1);renderer.setSize(aspect>=1?size:Math.round(size*aspect),aspect>=1?Math.round(size/aspect):size,false);if($('#transparent').checked){scene.background=null;floor.visible=false;grid.visible=false}box.visible=false;gizmo.visible=false;renderer.render(scene,camera);const url=renderer.domElement.toDataURL('image/png'),binary=atob(url.split(',')[1]),bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);download(new Blob([bytes],{type:'image/png'}),'FORM-产品布景.png');say('已导出 PNG，保留当前相机与光影')}catch(e){say('导出失败：'+e.message)}finally{scene.background=bg;floor.visible=floorVisible;grid.visible=gridVisible;box.visible=boxVisible;gizmo.visible=gizmoVisible;renderer.setPixelRatio(ratio);renderer.setSize(old.x,old.y,false);renderer.render(scene,camera)}}$('#export').onclick=$('#export-2').onclick=exportPng;
const raycaster=new T.Raycaster(),ndc=new T.Vector2(),plane=new T.Plane(),hitPoint=new T.Vector3(),offset=new T.Vector3();let pointerDrag=null;
function ray(e){const r=renderer.domElement.getBoundingClientRect();ndc.set((e.clientX-r.left)/r.width*2-1,-(e.clientY-r.top)/r.height*2+1);raycaster.setFromCamera(ndc,camera)}
renderer.domElement.addEventListener('pointerdown',e=>{if(e.button!==0||gizmo.axis||gizmo.dragging)return;ray(e);const found=raycaster.intersectObjects(items().filter(o=>o.visible),true)[0];if(!found)return;let root=found.object;while(root.parent!==objects)root=root.parent;select(root);if(currentTool==='translate'||currentTool==='rotate'){controls.enabled=false;plane.setFromNormalAndCoplanarPoint(camera.getWorldDirection(new T.Vector3()),root.position);if(raycaster.ray.intersectPlane(plane,hitPoint))offset.copy(root.position).sub(hitPoint);pointerDrag={x:e.clientX,y:e.clientY,object:root};renderer.domElement.setPointerCapture(e.pointerId)}});
renderer.domElement.addEventListener('pointermove',e=>{if(!pointerDrag||gizmo.dragging)return;const d=pointerDrag;if(currentTool==='translate'){ray(e);if(raycaster.ray.intersectPlane(plane,hitPoint))d.object.position.copy(hitPoint).add(offset)}else if(currentTool==='rotate'){d.object.rotation.y+=(e.clientX-d.x)*.01;d.object.rotation.x+=(e.clientY-d.y)*.01}d.x=e.clientX;d.y=e.clientY;syncObject();box.update()});
function endPointer(){if(pointerDrag){pointerDrag=null;controls.enabled=true;record();scheduleSave()}}renderer.domElement.addEventListener('pointerup',endPointer);renderer.domElement.addEventListener('pointercancel',endPointer);renderer.domElement.addEventListener('lostpointercapture',endPointer);
window.addEventListener('keydown',e=>{if(['INPUT','SELECT','TEXTAREA'].includes(document.activeElement.tagName)||$('#help').open)return;if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'){e.preventDefault();restoreHistory(historyIndex+(e.shiftKey?1:-1));return}const tools={w:'translate',e:'rotate',r:'scale',q:'orbit'};if(tools[e.key.toLowerCase()])setTool(tools[e.key.toLowerCase()]);if(e.key.toLowerCase()==='f')fit();if(e.key==='Escape')setTool('orbit');if(selected&&e.key.startsWith('Arrow')&&currentTool!=='orbit'){e.preventDefault();const delta=e.shiftKey?.5:.1;if(currentTool==='rotate'){if(e.key==='ArrowLeft')selected.rotation.y-=.1;if(e.key==='ArrowRight')selected.rotation.y+=.1;if(e.key==='ArrowUp')selected.rotation.x-=.1;if(e.key==='ArrowDown')selected.rotation.x+=.1}else{if(e.key==='ArrowLeft')selected.position.x-=delta;if(e.key==='ArrowRight')selected.position.x+=delta;if(e.key==='ArrowUp')selected.position.y+=delta;if(e.key==='ArrowDown')selected.position.y-=delta}syncObject();record();scheduleSave()}});
function resize(){const w=stage.clientWidth,h=stage.clientHeight;if(!w||!h)return;renderer.setSize(w,h,false);const aspect=w/h;if(camera.isPerspectiveCamera)camera.aspect=aspect;else{camera.left=-4*aspect;camera.right=4*aspect}camera.updateProjectionMatrix()}new ResizeObserver(resize).observe(stage);
let shadowTick=0;
function updateShadows(){
 const bounds=new T.Box3();items().filter(o=>o.visible).forEach(o=>bounds.expandByObject(o));if(bounds.isEmpty())return;
 const center=bounds.getCenter(new T.Vector3()),radius=T.MathUtils.clamp(bounds.getSize(new T.Vector3()).length()*.65,5,100);
 const angle=T.MathUtils.degToRad(+$('#key-angle').value),height=T.MathUtils.degToRad(+$('#key-height').value);
 key.target.position.copy(center);key.position.copy(center).addScaledVector(new T.Vector3(Math.sin(angle)*Math.cos(height),Math.sin(height),Math.cos(angle)*Math.cos(height)),radius*2+10);
 Object.assign(key.shadow.camera,{left:-radius,right:radius,top:radius,bottom:-radius,far:radius*4+40});key.shadow.camera.updateProjectionMatrix();
}
function draw(){requestAnimationFrame(draw);if(shadowTick++%30===0)updateShadows();controls.update();if(selected&&box.visible)box.update();renderer.render(scene,camera)}applyLights();resize();draw();
await busy(async()=>{let restored=false;try{db=await openDb();let saved=await new Promise((resolve,reject)=>{const r=db.transaction('projects','readonly').objectStore('projects').get('last');r.onsuccess=()=>resolve(r.result);r.onerror=reject});if(!saved){try{const response=await fetch('/api/project');if(response.ok)saved=(await response.json()).project}catch{}}if(saved){await loadData(saved);restored=true;try{await dbPut(data())}catch(e){console.warn('应用文件夹备份未完成',e)}$('#save-state').textContent='已恢复此浏览器中的布景';say('已恢复布景。可继续编辑，或载入不同产品')}}catch(e){console.warn('本地布景恢复失败',e)}if(!restored){const sample=products.find(p=>p.key==='laneige');jarTemplate=await sample.create(renderer);jarTemplate.position.y+=sample.yOffset;add(createSizedModel(jarTemplate,sample.size),'面霜示意 · 50 ml','示意产品 · 可移动、旋转或移除',{photoSource:sample.references[0],photoConfig:{method:sample.key,tolerance:35},photoResearch:sample.dossier});say('示意产品已就绪，点击“图片生成产品”导入你的产品')}setTool('orbit')});

$('#edit-photo').onclick=async()=>{if(!selected)return;const target=selected;await busy(async()=>{const result=await showPhotoFlow(target.userData.photoSource||(target.userData.generatedRecipe?'':'assets/reference.png'),target.name,{config:{...target.userData.photoConfig,physicalSize:target.userData.physicalSize},extraSources:target.userData.photoExtras,generatedRecipe:target.userData.generatedRecipe,generationId:target.userData.generationId,research:target.userData.photoResearch,edit:true});if(!result)return;const next=normalized(result.model);target.clear();while(next.children.length)target.add(next.children[0]);target.userData.kind=result.config.method!=='parts'?'已研究专属模型 · '+(result.research?.product||'产品'):'分件建模起点 · 需逐款校准';target.userData.photoSource=result.source;target.userData.photoConfig=result.config;target.userData.photoExtras=result.extraSources;target.userData.photoResearch=result.research;target.userData.physicalSize=next.userData.physicalSize;for(const k of ['generatedRecipe','generatedProfile','generationId','generatedRenderRevision'])if(next.userData[k])target.userData[k]=next.userData[k];select(target);applyLights();record();scheduleSave();say('已更新产品分件还原与材质')})};

importQueue=importQueue.then(()=>resumePending());

// All editions expose the same common geometry and lighting shortcuts.
$('#quick-guide').hidden=!studioConfig.showQuickGuide;$('#quick-guide').open=false;

function setSurface(id){for(const [key,value] of Object.entries(surfaceDefaults(id)))$('#'+key).value=value;applyLights();record();scheduleSave()}
$('#floor-material').onchange=e=>setSurface(e.target.value);
$('#surface-reset').onclick=()=>setSurface($('#floor-material').value);
function syncTheme(){
 const theme=getSceneTheme(sceneTheme.id);$('#theme-current').textContent=theme?'当前：'+theme.name:'保留当前自定义布景';
 $('#theme-clear').disabled=!sceneTheme.id;
 $$('[data-theme]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.theme===sceneTheme.id)));
}
async function applyTheme(id){await busy(async()=>{
 const theme=getSceneTheme(id);if(!theme)return;
 const font=['618','double11'].includes(id)?await loadThemeFont():null;
 const bounds=new T.Box3();items().filter(o=>o.visible&&!o.userData.themeDecoration).forEach(o=>bounds.expandByObject(o));
 const decorations=createThemeDecorations(id,bounds,font),baseline=sceneTheme.baseline||{settings:settings(),camera:cameraState()};
 const previous=selected;
 replaceThemeDecorations(objects,decorations);
 decorations.forEach(o=>prepare(o,o.name,o.userData.kind));sceneTheme={id,baseline:structuredClone(baseline)};
 restoreSettings({...settings(),...themeSettings(id)});select(items().includes(previous)?previous:items()[0]||null);fit();syncTheme();record();scheduleSave();
 say('已应用 '+theme.name+' · 保留原有产品和道具，装饰可单独编辑或撤销');
})}
for(const theme of sceneThemes){
 const button=document.createElement('button');button.className='theme-card theme-'+theme.id;button.dataset.theme=theme.id;button.setAttribute('aria-pressed','false');
 const symbol={'618':'618',double11:'11.11',christmas:'✦',newyear:'春'}[theme.id];
 button.innerHTML='<span class="theme-art" aria-hidden="true"><i></i><b>'+symbol+'</b><em></em></span><span class="theme-name">'+theme.name+'</span><small>'+theme.description+'</small>';
 button.onclick=()=>applyTheme(theme.id);$('#scene-themes').append(button);
}
$('#theme-clear').onclick=()=>{if(!sceneTheme.id)return;const baseline=sceneTheme.baseline,previous=selected;replaceThemeDecorations(objects,[]);sceneTheme={id:null,baseline:null};if(baseline)restoreSettings(baseline.settings,baseline.camera);select(items().includes(previous)?previous:items()[0]||null);syncTheme();record();scheduleSave();say('已移除主题装饰并恢复原布景参数；产品和手动道具保持当前摆放')};
$('#open-themes').onclick=()=>revealInspectorSection('scene','themes-section');
syncTheme();
