import {Euler,MathUtils,OrthographicCamera,type Object3D} from 'three';
import type {Bundle} from './types';

export const catalogBodyYaw=(disableRotation=false)=>disableRotation?180:200;

// YSM's 52×90 card reserves the last 20 units for the nameplate. The GUI
// transform is Rz(180) Rx(-10) Ry(180 - bodyYaw) in screen coordinates.
// Three looks along +Z here. Moving the camera requires the inverse Y angle.
export function catalogCamera(model:Object3D,catalog?:Bundle['catalog'],purpose:'card'|'thumbnail'='card'){
    const {widthScale=.7,heightScale=.7}=catalog??{};
    // PreviewRenderHost captures the full 52×90 at 3x with the ordinary
    // GUI angle. Only a live card reserves a nameplate and may disable rotation.
    const disableRotation=purpose==='card'&&!!catalog?.disableRotation;
    const height=purpose==='card'?70:90;
    model.position.y=.01;
    model.scale.set(widthScale,heightScale,widthScale);
    const scale=30,top=65+(disableRotation?5.5:0);
    const camera=new OrthographicCamera(-26/scale,26/scale,top/scale,(top-height)/scale,.01,128);
    const yaw=MathUtils.degToRad(catalogBodyYaw(disableRotation)-180);
    const pitch=MathUtils.degToRad(disableRotation?0:10);
    camera.position.set(0,0,-64).applyEuler(new Euler(pitch,yaw,0,'YXZ'));
    camera.lookAt(0,0,0);
    camera.updateMatrixWorld();
    return camera;
}
