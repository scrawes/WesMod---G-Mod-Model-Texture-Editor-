import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { FolderOpen, FolderUp } from 'lucide-react';
import {
  AttachmentItem,
  BrushSettings,
  CameraPreset,
  GizmoMode,
  GpuDeviceInfo,
  MaterialSlot,
  MeshTransform,
  ParsedSourceMesh,
  ParsedSourceModel,
  PosePreset,
  SelectionTarget,
  StudioRenderSettings,
  StudioToneMappingMode,
  ViewportToolMode,
} from '../types/gmod';
import { computeBoneWorldMatrices } from '../source/smdCodec';
import { buildGeometryFromCustomMesh } from '../source/meshImporter';
import { computeCharacterBasis, computeMeshBounds } from '../source/autoAlign';
import { applyCpuSkinningToBuffers, computePosedBoneTransforms } from '../source/poseEngine';
import { compositeMaterialToDataUrl } from '../source/vtfCodec';
import {
  buildStudioLightRigGroup,
  queryWebGLGpuInfo,
  RESOLUTION_MAP,
} from '../source/studioRenderer';

export interface Viewport3DHandle {
  getGpuInfo: () => GpuDeviceInfo;
  captureGpuRender: (settings: StudioRenderSettings) => Promise<string>;
  captureContactSheet: (settings: StudioRenderSettings) => Promise<string>;
}

interface Viewport3DProps {
  model: ParsedSourceModel | null;
  materials: MaterialSlot[];
  attachments: AttachmentItem[];
  selection: SelectionTarget;
  selectedBoneName: string;
  modelScale: number;
  modelYawOffset: number;
  showSkeleton: boolean;
  showWireframe: boolean;
  gizmoMode: GizmoMode;
  toolMode: ViewportToolMode;
  posePreset: PosePreset;
  brushSettings: BrushSettings;
  cameraPreset: CameraPreset;
  cameraTrigger: number;
  focusTrigger: number;
  onSelectTarget: (target: SelectionTarget) => void;
  onSelectBone: (boneName: string) => void;
  onUpdateAttachmentTransform: (
    id: string,
    position: [number, number, number],
    rotation: [number, number, number],
    scale: [number, number, number]
  ) => void;
  onUpdateMeshTransform: (id: string, transform: MeshTransform) => void;
  onPaintStrokeOnMaterial?: (
    materialId: string,
    uvFrom: [number, number],
    uvTo: [number, number],
    isStart: boolean,
    isEnd: boolean
  ) => void;
  onStampDecalAtUV?: (materialId: string, u: number, v: number) => void;
  onEraseTrianglesAtPoint?: (
    meshId: string,
    pointBindSpace: [number, number, number],
    radius: number,
    isStart: boolean
  ) => void;
  onSculptMeshAtPoint?: (
    meshId: string,
    pointBindSpace: [number, number, number],
    normalBindSpace: [number, number, number],
    radius: number,
    dir: 1 | -1,
    isStart: boolean
  ) => void;
  onDropDataTransfer: (dt: DataTransfer) => void;
  onRequestUploadFiles: () => void;
  onRequestUploadFolder: () => void;
  studioSettings?: StudioRenderSettings;
  previewStudioMode?: boolean;
}

const CAMERA_PRESETS: Record<CameraPreset, { pos: [number, number, number]; target: [number, number, number] }> = {
  threequarter: { pos: [1.55, 1.45, 2.25], target: [0, 0.96, 0] },
  front: { pos: [0, 1.15, 2.55], target: [0, 0.96, 0] },
  side: { pos: [2.55, 1.15, 0], target: [0, 0.96, 0] },
  back: { pos: [0, 1.15, -2.55], target: [0, 0.96, 0] },
  head: { pos: [0.38, 1.72, 0.85], target: [0, 1.66, 0.02] },
  torso: { pos: [0.55, 1.32, 1.25], target: [0, 1.22, 0] },
};

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 10, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.65)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.25)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function getProcessedTextureKey(slot: MaterialSlot): string {
  const decalKey = (slot.decals ?? [])
    .filter((d) => d.visible)
    .map(
      (d) =>
        `${d.id}:${d.u.toFixed(3)}:${d.v.toFixed(3)}:${d.scale.toFixed(3)}:${d.rotationDeg}:${d.opacity.toFixed(2)}:${d.blendMode}`
    )
    .join(',');
  return `${slot.previewDataUrl ?? ''}|${slot.paintLayerDataUrl ?? ''}|${decalKey}|${slot.color2}|${slot.tintIntensity}|${slot.brightness}|${slot.contrast}|${slot.saturation}`;
}

function setTextureWithLruCap(
  textureCache: Map<string, THREE.Texture>,
  lastSlotTexCache: Map<string, THREE.Texture>,
  key: string,
  tex: THREE.Texture
) {
  if (textureCache.has(key)) {
    textureCache.delete(key);
  }
  textureCache.set(key, tex);
  if (textureCache.size > 96) {
    const activeSet = new Set(lastSlotTexCache.values());
    for (const [k, oldTex] of textureCache.entries()) {
      if (textureCache.size <= 72) break;
      if (!activeSet.has(oldTex) && oldTex !== tex) {
        textureCache.delete(k);
        oldTex.dispose();
      }
    }
  }
}

function buildStandardMaterialFromSlot(
  slot: MaterialSlot,
  textureCache: Map<string, THREE.Texture>,
  lastSlotTexCache: Map<string, THREE.Texture>,
  renderer: THREE.WebGLRenderer,
  requestRender: () => void,
  showWireframe: boolean,
  emissiveHighlight: boolean,
  doubleSidedFallback = false
): THREE.MeshStandardMaterial {
  const hasLayers =
    slot.tintIntensity > 0 ||
    slot.brightness !== 0 ||
    slot.contrast !== 1 ||
    slot.saturation !== 1 ||
    Boolean(slot.paintLayerDataUrl) ||
    Boolean(slot.decals?.some((d) => d.visible));

  const mat = new THREE.MeshStandardMaterial({
    color: hasLayers ? new THREE.Color('#ffffff') : new THREE.Color(slot.color2 || '#ffffff'),
    roughness: slot.roughness,
    metalness: slot.metalness,
    wireframe: showWireframe,
    side: slot.nocull || doubleSidedFallback ? THREE.DoubleSide : THREE.FrontSide,
    transparent: slot.translucent || Boolean(slot.additive),
    opacity: slot.translucent ? 0.85 : 1.0,
    blending: slot.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    alphaTest: slot.alphatest ? 0.4 : 0,
    emissive: emissiveHighlight ? new THREE.Color(0xf3efe6) : new THREE.Color(0x000000),
    emissiveIntensity: emissiveHighlight ? 0.11 : 0,
  });

  if (slot.previewDataUrl || slot.paintLayerDataUrl || slot.decals?.some((d) => d.visible)) {
    const cacheKey = getProcessedTextureKey(slot);
    const cached = textureCache.get(cacheKey);
    if (cached) {
      mat.map = cached;
      lastSlotTexCache.set(slot.id, cached);
    } else if (!hasLayers && slot.previewDataUrl) {
      const loader = new THREE.TextureLoader();
      const tex = loader.load(slot.previewDataUrl, () => {
        requestRender();
      });
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
      lastSlotTexCache.set(slot.id, tex);
      setTextureWithLruCap(textureCache, lastSlotTexCache, cacheKey, tex);
      mat.map = tex;
    } else {
      const prevTex = lastSlotTexCache.get(slot.id);
      if (prevTex) {
        mat.map = prevTex;
      }
      compositeMaterialToDataUrl(slot)
        .then((dataUrl) => {
          const img = new Image();
          img.onload = () => {
            const tex = new THREE.Texture(img);
            tex.colorSpace = THREE.SRGBColorSpace;
            tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
            tex.needsUpdate = true;
            lastSlotTexCache.set(slot.id, tex);
            setTextureWithLruCap(textureCache, lastSlotTexCache, cacheKey, tex);
            mat.map = tex;
            mat.needsUpdate = true;
            requestRender();
          };
          img.src = dataUrl;
        })
        .catch(() => {});
    }
  }

  if (slot.bumpmapDataUrl) {
    const bumpKey = `bump|${slot.bumpmapDataUrl}`;
    const cachedBump = textureCache.get(bumpKey);
    if (cachedBump) {
      mat.normalMap = cachedBump;
    } else {
      const loader = new THREE.TextureLoader();
      const tex = loader.load(slot.bumpmapDataUrl, () => {
        requestRender();
      });
      setTextureWithLruCap(textureCache, lastSlotTexCache, bumpKey, tex);
      mat.normalMap = tex;
    }
  }

  if (slot.selfillum && slot.selfIllumDataUrl && !emissiveHighlight) {
    const illumKey = `illum|${slot.selfIllumDataUrl}`;
    const cachedIllum = textureCache.get(illumKey);
    if (cachedIllum) {
      mat.emissiveMap = cachedIllum;
      mat.emissive = new THREE.Color('#ffffff');
      mat.emissiveIntensity = 1.0;
    } else {
      const loader = new THREE.TextureLoader();
      const tex = loader.load(slot.selfIllumDataUrl, () => {
        requestRender();
      });
      tex.colorSpace = THREE.SRGBColorSpace;
      setTextureWithLruCap(textureCache, lastSlotTexCache, illumKey, tex);
      mat.emissiveMap = tex;
      mat.emissive = new THREE.Color('#ffffff');
      mat.emissiveIntensity = 1.0;
    }
  }

  return mat;
}

function mapToneMapping(mode: StudioToneMappingMode): THREE.ToneMapping {
  if (mode === 'agx') return THREE.AgXToneMapping;
  if (mode === 'neutral') return THREE.NeutralToneMapping;
  return THREE.ACESFilmicToneMapping;
}

function disposeGroupLights(group: THREE.Group) {
  group.traverse((obj) => {
    if (
      obj instanceof THREE.DirectionalLight ||
      obj instanceof THREE.SpotLight ||
      obj instanceof THREE.PointLight
    ) {
      if (obj.shadow?.map) {
        obj.shadow.map.dispose();
      }
    }
    if (typeof (obj as { dispose?: () => void }).dispose === 'function') {
      (obj as { dispose: () => void }).dispose();
    }
  });
}

export const Viewport3D = forwardRef<Viewport3DHandle, Viewport3DProps>(({
  model,
  materials,
  attachments,
  selection,
  selectedBoneName,
  modelScale,
  modelYawOffset,
  showSkeleton,
  showWireframe,
  gizmoMode,
  toolMode,
  posePreset,
  brushSettings,
  cameraPreset,
  cameraTrigger,
  focusTrigger,
  onSelectTarget,
  onSelectBone,
  onUpdateAttachmentTransform,
  onUpdateMeshTransform,
  onPaintStrokeOnMaterial,
  onStampDecalAtUV,
  onEraseTrianglesAtPoint,
  onSculptMeshAtPoint,
  onDropDataTransfer,
  onRequestUploadFiles,
  onRequestUploadFolder,
  studioSettings,
  previewStudioMode = false,
}, ref) => {
  const mountRef = useRef<HTMLDivElement>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [contextLost, setContextLost] = useState(false);
  const [rebuildTick, setRebuildTick] = useState(0);
  const pendingRebuildRef = useRef({ character: false, attachments: false });

  const latestPropsRef = useRef({
    model,
    attachments,
    toolMode,
    posePreset,
    brushSettings,
    onSelectTarget,
    onSelectBone,
    onUpdateAttachmentTransform,
    onUpdateMeshTransform,
    onPaintStrokeOnMaterial,
    onStampDecalAtUV,
    onEraseTrianglesAtPoint,
    onSculptMeshAtPoint,
  });
  latestPropsRef.current = {
    model,
    attachments,
    toolMode,
    posePreset,
    brushSettings,
    onSelectTarget,
    onSelectBone,
    onUpdateAttachmentTransform,
    onUpdateMeshTransform,
    onPaintStrokeOnMaterial,
    onStampDecalAtUV,
    onEraseTrianglesAtPoint,
    onSculptMeshAtPoint,
  };

  const sceneRefs = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    renderer: THREE.WebGLRenderer;
    orbit: OrbitControls;
    transform: TransformControls;
    rigRootGroup: THREE.Group;
    characterGroup: THREE.Group;
    skeletonGroup: THREE.Group;
    attachmentsGroup: THREE.Group;
    defaultLightsGroup: THREE.Group;
    studioLightsGroup: THREE.Group | null;
    grid: THREE.GridHelper;
    shadowPlane: THREE.Mesh;
    brushCursor: THREE.Mesh;
    unitSphereGeo: THREE.SphereGeometry;
    fallbackMat: THREE.MeshStandardMaterial;
    characterMeshes: Map<string, THREE.Mesh>;
    attachmentMeshes: Map<string, THREE.Mesh>;
    bonePickables: THREE.Mesh[];
    boneLineSegments: THREE.LineSegments | null;
    boneWorldMats: Map<number, THREE.Matrix4>;
    basisForward: THREE.Vector3;
    basisLeft: THREE.Vector3;
    requestRender: () => void;
    camTargetPos: THREE.Vector3 | null;
    camTargetLook: THREE.Vector3 | null;
    textureCache: Map<string, THREE.Texture>;
    lastSlotTexCache: Map<string, THREE.Texture>;
    isSoftwareGl: boolean;
  } | null>(null);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      try {
        const gl = document.createElement('canvas').getContext('webgl2');
        if (!gl) return true;
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
        const gpu = String(gl.getParameter(param));
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    const width = Math.max(container.clientWidth, 320);
    const height = Math.max(container.clientHeight, 320);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      alpha: true,
      powerPreference: 'high-performance',
    });
    if (!isSoftwareGl) {
      RectAreaLightUniformsLib.init();
    }
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => {
      setContextLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x08080a);
    scene.fog = new THREE.FogExp2(0x08080a, 0.055);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    scene.environment = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.05, 50);
    camera.position.set(...CAMERA_PRESETS.threequarter.pos);

    const orbit = new OrbitControls(camera, renderer.domElement);
    orbit.target.set(...CAMERA_PRESETS.threequarter.target);
    orbit.enableDamping = !isSoftwareGl;
    orbit.dampingFactor = 0.07;
    orbit.minDistance = 0.08;
    orbit.maxDistance = 12.0;
    orbit.maxPolarAngle = Math.PI * 0.92;
    orbit.update();

    const transform = new TransformControls(camera, renderer.domElement);
    transform.setSize(0.72);
    transform.setSpace('local');
    const transformHelper = transform.getHelper();
    scene.add(transformHelper);

    const defaultLightsGroup = new THREE.Group();
    const hemi = new THREE.HemisphereLight(0xf3efe6, 0x141418, 0.78);
    defaultLightsGroup.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff5e8, 2.2);
    keyLight.position.set(2.8, 4.2, 3.0);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.left = -2.2;
    keyLight.shadow.camera.right = 2.2;
    keyLight.shadow.camera.top = 2.6;
    keyLight.shadow.camera.bottom = -0.5;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    defaultLightsGroup.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xe7e2d8, 1.15);
    rimLight.position.set(-2.5, 2.4, -2.6);
    defaultLightsGroup.add(rimLight);
    scene.add(defaultLightsGroup);

    const grid = new THREE.GridHelper(8, 32, 0x2a2a33, 0x141418);
    grid.position.y = 0;
    scene.add(grid);

    const shadowTex = createContactShadowTexture();
    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(1.4, 1.4),
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        opacity: 0.6,
        depthWrite: false,
      })
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = 0.003;
    scene.add(shadowPlane);

    const brushCursor = new THREE.Mesh(
      new THREE.RingGeometry(0.84, 1.0, 28),
      new THREE.MeshBasicMaterial({
        color: 0xf3efe6,
        side: THREE.DoubleSide,
        depthTest: false,
        transparent: true,
        opacity: 0.88,
      })
    );
    brushCursor.visible = false;
    brushCursor.renderOrder = 30;
    scene.add(brushCursor);

    const rigRootGroup = new THREE.Group();
    const characterGroup = new THREE.Group();
    const skeletonGroup = new THREE.Group();
    const attachmentsGroup = new THREE.Group();
    rigRootGroup.add(characterGroup);
    rigRootGroup.add(skeletonGroup);
    rigRootGroup.add(attachmentsGroup);
    scene.add(rigRootGroup);

    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    const clock = new THREE.Clock();

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || !gl.fenceSync) {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function requestRender() {
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        renderDirty = false;
        const dt = Math.min(clock.getDelta(), 0.05);
        let animatingCam = false;

        if (sceneRefs.current?.camTargetPos && sceneRefs.current?.camTargetLook) {
          const targetP = sceneRefs.current.camTargetPos;
          const targetL = sceneRefs.current.camTargetLook;
          if (isSoftwareGl) {
            camera.position.copy(targetP);
            orbit.target.copy(targetL);
            sceneRefs.current.camTargetPos = null;
            sceneRefs.current.camTargetLook = null;
          } else {
            const k = 10;
            camera.position.x = THREE.MathUtils.damp(camera.position.x, targetP.x, k, dt);
            camera.position.y = THREE.MathUtils.damp(camera.position.y, targetP.y, k, dt);
            camera.position.z = THREE.MathUtils.damp(camera.position.z, targetP.z, k, dt);
            orbit.target.x = THREE.MathUtils.damp(orbit.target.x, targetL.x, k, dt);
            orbit.target.y = THREE.MathUtils.damp(orbit.target.y, targetL.y, k, dt);
            orbit.target.z = THREE.MathUtils.damp(orbit.target.z, targetL.z, k, dt);
            if (
              camera.position.distanceTo(targetP) < 0.01 &&
              orbit.target.distanceTo(targetL) < 0.01
            ) {
              sceneRefs.current.camTargetPos = null;
              sceneRefs.current.camTargetLook = null;
            } else {
              animatingCam = true;
            }
          }
        }

        orbit.update();
        renderer.render(scene, camera);

        const done = () => {
          renderBusy = false;
          if (renderDirty || animatingCam) requestRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    }

    orbit.addEventListener('start', () => {
      if (sceneRefs.current) {
        sceneRefs.current.camTargetPos = null;
        sceneRefs.current.camTargetLook = null;
      }
    });
    orbit.addEventListener('change', requestRender);

    transform.addEventListener('dragging-changed', (event) => {
      orbit.enabled = !event.value;
      if (!event.value && (pendingRebuildRef.current.character || pendingRebuildRef.current.attachments)) {
        setRebuildTick((t) => t + 1);
      }
    });
    transform.addEventListener('change', requestRender);
    transform.addEventListener('objectChange', () => {
      const obj = transform.object;
      if (!obj || !sceneRefs.current) return;

      const attId = obj.userData.attachmentId as string | undefined;
      if (attId) {
        const boneId = obj.userData.boneId as number | undefined;
        const boneWorld =
          boneId !== undefined
            ? (sceneRefs.current.boneWorldMats.get(boneId) ?? new THREE.Matrix4())
            : new THREE.Matrix4();
        const invBone = boneWorld.clone().invert();
        const rigInv = sceneRefs.current.rigRootGroup.matrixWorld.clone().invert();
        const objInRig = rigInv.multiply(obj.matrixWorld);
        const localMat = invBone.multiply(objInRig);

        const pos = new THREE.Vector3();
        const quat = new THREE.Quaternion();
        const scl = new THREE.Vector3();
        localMat.decompose(pos, quat, scl);
        const euler = new THREE.Euler().setFromQuaternion(quat);

        latestPropsRef.current.onUpdateAttachmentTransform(
          attId,
          [Number(pos.x.toFixed(4)), Number(pos.y.toFixed(4)), Number(pos.z.toFixed(4))],
          [
            Number(THREE.MathUtils.radToDeg(euler.x).toFixed(1)),
            Number(THREE.MathUtils.radToDeg(euler.y).toFixed(1)),
            Number(THREE.MathUtils.radToDeg(euler.z).toFixed(1)),
          ],
          [Number(scl.x.toFixed(3)), Number(scl.y.toFixed(3)), Number(scl.z.toFixed(3))]
        );
        return;
      }

      const meshId = obj.userData.meshId as string | undefined;
      const pivot = obj.userData.pivot as [number, number, number] | undefined;
      if (meshId && pivot) {
        const euler = new THREE.Euler().setFromQuaternion(obj.quaternion);
        latestPropsRef.current.onUpdateMeshTransform(meshId, {
          position: [
            Number((obj.position.x - pivot[0]).toFixed(4)),
            Number((obj.position.y - pivot[1]).toFixed(4)),
            Number((obj.position.z - pivot[2]).toFixed(4)),
          ],
          rotation: [
            Number(THREE.MathUtils.radToDeg(euler.x).toFixed(1)),
            Number(THREE.MathUtils.radToDeg(euler.y).toFixed(1)),
            Number(THREE.MathUtils.radToDeg(euler.z).toFixed(1)),
          ],
          scale: [
            Number(obj.scale.x.toFixed(3)),
            Number(obj.scale.y.toFixed(3)),
            Number(obj.scale.z.toFixed(3)),
          ],
        });
      }
    });

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downPos = { x: 0, y: 0 };
    let isBrushing = false;
    let lastPaintUv: [number, number] | null = null;
    let lastPaintMatId: string | null = null;
    let lastSculptStamp = 0;

    const extractBindSpaceHit = (hit: THREE.Intersection): {
      meshId: string;
      point: [number, number, number];
      normal: [number, number, number];
    } | null => {
      const obj = hit.object as THREE.Mesh;
      const meshId = obj.userData.meshId as string | undefined;
      const srcMesh = obj.userData.sourceMesh as ParsedSourceMesh | undefined;
      if (!meshId || !srcMesh) return null;

      const triMap = obj.userData.triMap as Uint32Array | undefined;
      const faceIdx = hit.faceIndex ?? 0;
      const origTri = triMap ? triMap[faceIdx] : faceIdx;
      const i0 = srcMesh.indices[origTri * 3] ?? 0;
      const i1 = srcMesh.indices[origTri * 3 + 1] ?? 0;
      const i2 = srcMesh.indices[origTri * 3 + 2] ?? 0;

      const px =
        ((srcMesh.positions[i0 * 3] ?? 0) +
          (srcMesh.positions[i1 * 3] ?? 0) +
          (srcMesh.positions[i2 * 3] ?? 0)) /
        3;
      const py =
        ((srcMesh.positions[i0 * 3 + 1] ?? 0) +
          (srcMesh.positions[i1 * 3 + 1] ?? 0) +
          (srcMesh.positions[i2 * 3 + 1] ?? 0)) /
        3;
      const pz =
        ((srcMesh.positions[i0 * 3 + 2] ?? 0) +
          (srcMesh.positions[i1 * 3 + 2] ?? 0) +
          (srcMesh.positions[i2 * 3 + 2] ?? 0)) /
        3;

      const nx =
        ((srcMesh.normals[i0 * 3] ?? 0) +
          (srcMesh.normals[i1 * 3] ?? 0) +
          (srcMesh.normals[i2 * 3] ?? 0)) /
        3;
      const ny =
        ((srcMesh.normals[i0 * 3 + 1] ?? 1) +
          (srcMesh.normals[i1 * 3 + 1] ?? 1) +
          (srcMesh.normals[i2 * 3 + 1] ?? 1)) /
        3;
      const nz =
        ((srcMesh.normals[i0 * 3 + 2] ?? 0) +
          (srcMesh.normals[i1 * 3 + 2] ?? 0) +
          (srcMesh.normals[i2 * 3 + 2] ?? 0)) /
        3;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      return {
        meshId,
        point: [px, py, pz],
        normal: [nx / nLen, ny / nLen, nz / nLen],
      };
    };

    const raycastSurface = (clientX: number, clientY: number) => {
      const refs = sceneRefs.current;
      if (!refs) return [];
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const targets = [
        ...Array.from(refs.attachmentMeshes.values()),
        ...Array.from(refs.characterMeshes.values()),
      ];
      return raycaster.intersectObjects(targets, false);
    };

    const applyBrushAtEvent = (e: PointerEvent, isStart: boolean) => {
      const { toolMode: tm, brushSettings: bs } = latestPropsRef.current;
      const hits = raycastSurface(e.clientX, e.clientY);
      if (hits.length === 0) return false;
      const hit = hits[0];

      if (tm === 'paint' || tm === 'decal') {
        const matId = hit.object.userData.materialId as string | undefined;
        if (!matId || !hit.uv) return false;
        const uv2d: [number, number] = [
          Math.max(0, Math.min(1, hit.uv.x)),
          Math.max(0, Math.min(1, 1 - hit.uv.y)),
        ];
        if (tm === 'decal') {
          if (isStart) {
            latestPropsRef.current.onStampDecalAtUV?.(matId, uv2d[0], uv2d[1]);
          }
          return true;
        }
        const fromUv = !isStart && lastPaintUv && lastPaintMatId === matId ? lastPaintUv : uv2d;
        latestPropsRef.current.onPaintStrokeOnMaterial?.(matId, fromUv, uv2d, isStart, false);
        lastPaintUv = uv2d;
        lastPaintMatId = matId;
        return true;
      }

      if (tm === 'erase_tri') {
        const info = extractBindSpaceHit(hit);
        if (!info) return false;
        const now = performance.now();
        if (!isStart && now - lastSculptStamp < 45) return true;
        lastSculptStamp = now;
        latestPropsRef.current.onEraseTrianglesAtPoint?.(
          info.meshId,
          info.point,
          bs.meshBrushRadius,
          isStart
        );
        return true;
      }

      if (tm === 'sculpt_inflate') {
        const info = extractBindSpaceHit(hit);
        if (!info) return false;
        const now = performance.now();
        if (!isStart && now - lastSculptStamp < 45) return true;
        lastSculptStamp = now;
        latestPropsRef.current.onSculptMeshAtPoint?.(
          info.meshId,
          info.point,
          info.normal,
          bs.meshBrushRadius,
          bs.sculptDirection,
          isStart
        );
        return true;
      }

      return false;
    };

    const updateHoverCursor = (e: PointerEvent) => {
      const refs = sceneRefs.current;
      if (!refs) return;
      const { toolMode: tm, brushSettings: bs } = latestPropsRef.current;
      if (tm === 'gizmo') {
        if (refs.brushCursor.visible) {
          refs.brushCursor.visible = false;
          requestRender();
        }
        return;
      }
      const hits = raycastSurface(e.clientX, e.clientY);
      if (hits.length > 0 && hits[0].face) {
        const hit = hits[0];
        const worldNormal = hit.face!.normal
          .clone()
          .transformDirection(hit.object.matrixWorld)
          .normalize();
        const radius =
          tm === 'erase_tri' || tm === 'sculpt_inflate'
            ? bs.meshBrushRadius
            : Math.max(0.014, bs.sizePx * 0.0012);
        refs.brushCursor.position.copy(hit.point).addScaledVector(worldNormal, 0.003);
        refs.brushCursor.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), worldNormal);
        refs.brushCursor.scale.setScalar(radius);
        (refs.brushCursor.material as THREE.MeshBasicMaterial).color.setHex(
          tm === 'erase_tri' ? 0xf43f5e : tm === 'sculpt_inflate' ? 0x38bdf8 : 0xf3efe6
        );
        refs.brushCursor.visible = true;
        requestRender();
      } else if (refs.brushCursor.visible) {
        refs.brushCursor.visible = false;
        requestRender();
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      downPos = { x: e.clientX, y: e.clientY };
      const { toolMode: tm } = latestPropsRef.current;
      if (tm !== 'gizmo' && e.button === 0 && !e.altKey) {
        const hitHandled = applyBrushAtEvent(e, true);
        if (hitHandled) {
          isBrushing = true;
          orbit.enabled = false;
        }
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      updateHoverCursor(e);
      if (isBrushing) {
        applyBrushAtEvent(e, false);
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (isBrushing) {
        if (lastPaintMatId && lastPaintUv && latestPropsRef.current.toolMode === 'paint') {
          latestPropsRef.current.onPaintStrokeOnMaterial?.(
            lastPaintMatId,
            lastPaintUv,
            lastPaintUv,
            false,
            true
          );
        }
        isBrushing = false;
        lastPaintUv = null;
        lastPaintMatId = null;
        orbit.enabled = true;
        return;
      }

      if (transform.dragging) return;
      if (latestPropsRef.current.toolMode !== 'gizmo') return;
      if (e.button !== 0) return;
      const dx = e.clientX - downPos.x;
      const dy = e.clientY - downPos.y;
      if (Math.hypot(dx, dy) > 5) return;

      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);

      const refs = sceneRefs.current;
      if (!refs) return;

      const attHits = raycaster.intersectObjects(Array.from(refs.attachmentMeshes.values()), false);
      if (attHits.length > 0) {
        const hitId = attHits[0].object.userData.attachmentId as string;
        latestPropsRef.current.onSelectTarget({ kind: 'attachment', id: hitId });
        return;
      }

      if (refs.skeletonGroup.visible) {
        const boneHits = raycaster.intersectObjects(refs.bonePickables, false);
        if (boneHits.length > 0) {
          const boneName = boneHits[0].object.userData.boneName as string;
          latestPropsRef.current.onSelectBone(boneName);
          return;
        }
      }

      const meshHits = raycaster.intersectObjects(Array.from(refs.characterMeshes.values()), false);
      if (meshHits.length > 0) {
        const hitMeshId = meshHits[0].object.userData.meshId as string;
        latestPropsRef.current.onSelectTarget({ kind: 'mesh', id: hitMeshId });
        return;
      }

      latestPropsRef.current.onSelectTarget(null);
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);

    const resizeObserver = new ResizeObserver(() => {
      const w = Math.max(container.clientWidth, 320);
      const h = Math.max(container.clientHeight, 320);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    });
    resizeObserver.observe(container);

    const unitSphereGeo = new THREE.SphereGeometry(1, 10, 10);
    const fallbackMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      roughness: 0.7,
      metalness: 0.1,
    });

    sceneRefs.current = {
      scene,
      camera,
      renderer,
      orbit,
      transform,
      rigRootGroup,
      characterGroup,
      skeletonGroup,
      attachmentsGroup,
      defaultLightsGroup,
      studioLightsGroup: null,
      grid,
      shadowPlane,
      brushCursor,
      unitSphereGeo,
      fallbackMat,
      characterMeshes: new Map(),
      attachmentMeshes: new Map(),
      bonePickables: [],
      boneLineSegments: null,
      boneWorldMats: new Map(),
      basisForward: new THREE.Vector3(0, 0, 1),
      basisLeft: new THREE.Vector3(1, 0, 0),
      requestRender,
      camTargetPos: null,
      camTargetLook: null,
      textureCache: new Map(),
      lastSlotTexCache: new Map(),
      isSoftwareGl,
    };

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }
    requestRender();

    return () => {
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      transform.dispose();
      orbit.dispose();
      shadowTex.dispose();
      unitSphereGeo.dispose();
      fallbackMat.dispose();
      brushCursor.geometry.dispose();
      (brushCursor.material as THREE.Material).dispose();
      if (sceneRefs.current?.studioLightsGroup) {
        disposeGroupLights(sceneRefs.current.studioLightsGroup);
      }
      disposeGroupLights(defaultLightsGroup);
      sceneRefs.current?.textureCache.forEach((t) => t.dispose());
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      sceneRefs.current = null;
    };
  }, []);

  // 1. Rebuild Character Geometries + Skeleton (independent of materials/selection/tools)
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;
    if (refs.transform.dragging) {
      pendingRebuildRef.current.character = true;
      return;
    }
    pendingRebuildRef.current.character = false;

    if (!model || refs.transform.object?.parent === refs.characterGroup) {
      refs.transform.detach();
    }
    refs.rigRootGroup.scale.setScalar(modelScale);
    refs.rigRootGroup.updateMatrixWorld(true);

    const disposedMats = new Set<THREE.Material>();
    while (refs.characterGroup.children.length > 0) {
      const child = refs.characterGroup.children[0] as THREE.Mesh;
      refs.characterGroup.remove(child);
      child.geometry?.dispose();
      if (Array.isArray(child.material)) {
        child.material.forEach((m) => {
          if (m !== refs.fallbackMat) disposedMats.add(m);
        });
      } else if (child.material && child.material !== refs.fallbackMat) {
        disposedMats.add(child.material);
      }
    }
    disposedMats.forEach((m) => m.dispose());
    refs.characterMeshes.clear();

    while (refs.skeletonGroup.children.length > 0) {
      const c = refs.skeletonGroup.children[0] as THREE.Mesh | THREE.LineSegments;
      refs.skeletonGroup.remove(c);
      if (c.geometry !== refs.unitSphereGeo) {
        c.geometry?.dispose();
      }
      if (!Array.isArray(c.material)) c.material?.dispose();
    }
    refs.bonePickables = [];
    refs.boneLineSegments = null;

    if (!model) {
      refs.rigRootGroup.rotation.y = 0;
      refs.rigRootGroup.scale.setScalar(modelScale);
      refs.rigRootGroup.updateMatrixWorld(true);
      refs.boneWorldMats = new Map();
      refs.requestRender();
      return;
    }

    const bindMats = computeBoneWorldMatrices(model.bones);
    const basis = computeCharacterBasis(model.bones, bindMats);
    refs.basisForward = basis.forward;
    refs.basisLeft = basis.left;

    const poseRes = computePosedBoneTransforms(
      model.bones,
      posePreset,
      0,
      basis.forward,
      basis.left
    );
    refs.boneWorldMats = poseRes.boneWorldMats;

    refs.rigRootGroup.rotation.y = basis.autoYaw + THREE.MathUtils.degToRad(modelYawOffset);
    refs.rigRootGroup.scale.setScalar(modelScale);
    refs.rigRootGroup.updateMatrixWorld(true);

    const activeMeshKeys = new Set<string>();
    const allGroupedMeshKeys = new Set<string>();
    model.bodygroups.forEach((bg) => {
      bg.options.forEach((opt) => opt.meshKeys.forEach((k) => allGroupedMeshKeys.add(k)));
      const activeOpt = bg.options[bg.activeIndex] ?? bg.options[0];
      activeOpt?.meshKeys.forEach((k) => activeMeshKeys.add(k));
    });

    const isPosed = posePreset !== 'bind' && model.bones.length > 0;

    model.meshes.forEach((m) => {
      if (m.visible === false) return;
      const baseKey = m.name.replace(/_me_\d+$/, '');
      const isGrouped = allGroupedMeshKeys.has(m.name) || allGroupedMeshKeys.has(baseKey);
      if (isGrouped && !activeMeshKeys.has(m.name) && !activeMeshKeys.has(baseKey)) {
        return;
      }

      const bounds = computeMeshBounds(m.positions);
      const [cx, cy, cz] = bounds.center;

      const skinned = applyCpuSkinningToBuffers(
        m.positions,
        m.normals,
        m.skinIndices,
        m.skinWeights,
        poseRes.skinMatrices,
        m.inflateOffset ?? 0,
        m.vertexOffsets,
        isPosed
      );

      const posArr = new Float32Array(skinned.positions);
      for (let p = 0; p < posArr.length; p += 3) {
        posArr[p] -= cx;
        posArr[p + 1] -= cy;
        posArr[p + 2] -= cz;
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(skinned.normals, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(m.uvs), 2));

      let triMap: Uint32Array | undefined;
      if (m.indices.length > 0) {
        if (m.hiddenTriangles && m.hiddenTriangles.length > 0) {
          const hiddenSet = new Set(m.hiddenTriangles);
          const totalTris = Math.floor(m.indices.length / 3);
          const filteredIdx: number[] = [];
          const mapArr: number[] = [];
          for (let t = 0; t < totalTris; t++) {
            if (hiddenSet.has(t)) continue;
            filteredIdx.push(m.indices[t * 3], m.indices[t * 3 + 1], m.indices[t * 3 + 2]);
            mapArr.push(t);
          }
          geo.setIndex(new THREE.BufferAttribute(new Uint32Array(filteredIdx), 1));
          triMap = new Uint32Array(mapArr);
        } else {
          geo.setIndex(new THREE.BufferAttribute(new Uint32Array(m.indices), 1));
        }
      }

      const mesh = new THREE.Mesh(geo, refs.fallbackMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;

      const tr = m.transform;
      mesh.position.set(
        cx + (tr?.position[0] ?? 0),
        cy + (tr?.position[1] ?? 0),
        cz + (tr?.position[2] ?? 0)
      );
      if (tr) {
        mesh.rotation.set(
          THREE.MathUtils.degToRad(tr.rotation[0]),
          THREE.MathUtils.degToRad(tr.rotation[1]),
          THREE.MathUtils.degToRad(tr.rotation[2])
        );
        mesh.scale.set(
          Math.max(0.01, tr.scale[0]),
          Math.max(0.01, tr.scale[1]),
          Math.max(0.01, tr.scale[2])
        );
      }
      mesh.updateMatrixWorld(true);

      mesh.userData.meshId = m.id;
      mesh.userData.sourceMesh = m;
      mesh.userData.triMap = triMap;
      mesh.userData.pivot = [cx, cy, cz];
      refs.characterGroup.add(mesh);
      refs.characterMeshes.set(m.id, mesh);
    });

    const linePositions: number[] = [];
    const posVec = new THREE.Vector3();
    const parentVec = new THREE.Vector3();

    model.bones.forEach((b) => {
      const mat = poseRes.boneWorldMats.get(b.id);
      if (!mat) return;
      posVec.setFromMatrixPosition(mat);

      const jointMat = new THREE.MeshBasicMaterial({
        color: 0x94a3b8,
        depthTest: false,
      });
      const jointMesh = new THREE.Mesh(refs.unitSphereGeo, jointMat);
      jointMesh.scale.setScalar(0.014);
      jointMesh.position.copy(posVec);
      jointMesh.renderOrder = 10;
      jointMesh.userData.boneName = b.name;
      jointMesh.userData.boneId = b.id;
      refs.skeletonGroup.add(jointMesh);
      refs.bonePickables.push(jointMesh);

      if (b.parentId >= 0 && poseRes.boneWorldMats.has(b.parentId)) {
        parentVec.setFromMatrixPosition(poseRes.boneWorldMats.get(b.parentId)!);
        linePositions.push(parentVec.x, parentVec.y, parentVec.z, posVec.x, posVec.y, posVec.z);
      }
    });

    if (linePositions.length > 0) {
      const lineGeo = new THREE.BufferGeometry();
      lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(linePositions, 3));
      const lineMat = new THREE.LineBasicMaterial({
        color: 0x787772,
        transparent: true,
        opacity: 0.68,
        depthTest: false,
      });
      const lines = new THREE.LineSegments(lineGeo, lineMat);
      lines.renderOrder = 9;
      refs.skeletonGroup.add(lines);
      refs.boneLineSegments = lines;
    }

    refs.requestRender();
  }, [model, modelScale, modelYawOffset, posePreset, rebuildTick]);

  // 2. Rebuild Attachment Geometries (independent of material paints & tool switches)
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;
    if (refs.transform.dragging) {
      pendingRebuildRef.current.attachments = true;
      return;
    }
    pendingRebuildRef.current.attachments = false;

    if (refs.transform.object?.parent === refs.attachmentsGroup) {
      refs.transform.detach();
    }

    const disposedMats = new Set<THREE.Material>();
    while (refs.attachmentsGroup.children.length > 0) {
      const c = refs.attachmentsGroup.children[0] as THREE.Mesh;
      refs.attachmentsGroup.remove(c);
      c.geometry?.dispose();
      if (!Array.isArray(c.material) && c.material && c.material !== refs.fallbackMat) {
        disposedMats.add(c.material);
      }
    }
    disposedMats.forEach((m) => m.dispose());
    refs.attachmentMeshes.clear();

    if (!model) {
      refs.requestRender();
      return;
    }

    const boneMats = refs.boneWorldMats;

    attachments.forEach((item) => {
      if (!item.visible) return;
      const bone = model.bones.find((b) => b.name === item.targetBoneName) ?? model.bones[0];
      const boneWorld = bone ? (boneMats.get(bone.id) ?? new THREE.Matrix4()) : new THREE.Matrix4();

      const localMat = new THREE.Matrix4().compose(
        new THREE.Vector3(...item.position),
        new THREE.Quaternion().setFromEuler(
          new THREE.Euler(
            THREE.MathUtils.degToRad(item.rotation[0]),
            THREE.MathUtils.degToRad(item.rotation[1]),
            THREE.MathUtils.degToRad(item.rotation[2])
          )
        ),
        new THREE.Vector3(
          Math.max(0.01, item.scale[0]),
          Math.max(0.01, item.scale[1]),
          Math.max(0.01, item.scale[2])
        )
      );
      const finalMat = boneWorld.clone().multiply(localMat);

      const geo = buildGeometryFromCustomMesh(item.customMeshData);
      const mesh = new THREE.Mesh(geo, refs.fallbackMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;

      const wPos = new THREE.Vector3();
      const wQuat = new THREE.Quaternion();
      const wScale = new THREE.Vector3();
      finalMat.decompose(wPos, wQuat, wScale);

      mesh.position.copy(wPos);
      mesh.quaternion.copy(wQuat);
      mesh.scale.copy(wScale);
      mesh.updateMatrixWorld(true);

      mesh.userData.attachmentId = item.id;
      mesh.userData.boneId = bone?.id ?? 0;
      mesh.userData.materialId = item.materialId;

      refs.attachmentsGroup.add(mesh);
      refs.attachmentMeshes.set(item.id, mesh);
    });

    refs.requestRender();
  }, [attachments, model, modelScale, posePreset, rebuildTick]);

  // 3. Lightweight In-Place Material Sync (fast 60Hz paint updates without rebuilding geometry/skeleton)
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs || !model) return;

    const oldMats = new Set<THREE.Material>();
    refs.characterMeshes.forEach((mesh) => {
      if (!Array.isArray(mesh.material) && mesh.material && mesh.material !== refs.fallbackMat) {
        oldMats.add(mesh.material);
      }
    });
    refs.attachmentMeshes.forEach((mesh) => {
      if (!Array.isArray(mesh.material) && mesh.material && mesh.material !== refs.fallbackMat) {
        oldMats.add(mesh.material);
      }
    });

    const activeSkin = model.skinFamilies[model.activeSkinIndex] ?? model.skinFamilies[0];
    const threeMaterials = materials.map((slot) =>
      buildStandardMaterialFromSlot(
        slot,
        refs.textureCache,
        refs.lastSlotTexCache,
        refs.renderer,
        refs.requestRender,
        showWireframe,
        false
      )
    );

    const newFallback = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      roughness: 0.7,
      metalness: 0.1,
      wireframe: showWireframe,
    });

    const assignedMats = new Set<THREE.Material>();

    refs.characterMeshes.forEach((mesh) => {
      const src = mesh.userData.sourceMesh as ParsedSourceMesh | undefined;
      if (!src) return;
      const resolvedMatIndex = activeSkin?.textureIndices?.[src.materialIndex] ?? src.materialIndex;
      const targetSlot = materials[resolvedMatIndex] ?? materials[0];
      const baseMat = threeMaterials[resolvedMatIndex] ?? threeMaterials[0] ?? newFallback;
      const isSelected = selection?.kind === 'mesh' && selection.id === src.id;
      const mat = isSelected ? baseMat.clone() : baseMat;
      if (isSelected && mat instanceof THREE.MeshStandardMaterial) {
        mat.emissive = new THREE.Color(0xf3efe6);
        mat.emissiveIntensity = 0.1;
      }
      assignedMats.add(mat);
      mesh.material = mat;
      mesh.userData.materialId = targetSlot?.id;
    });

    refs.attachmentMeshes.forEach((mesh) => {
      const attId = mesh.userData.attachmentId as string | undefined;
      const item = attId ? attachments.find((a) => a.id === attId) : undefined;
      if (!item) return;
      const isSelected = selection?.kind === 'attachment' && selection.id === item.id;
      const linkedSlot = item.materialId
        ? materials.find((m) => m.id === item.materialId)
        : undefined;

      const mat = linkedSlot
        ? buildStandardMaterialFromSlot(
            linkedSlot,
            refs.textureCache,
            refs.lastSlotTexCache,
            refs.renderer,
            refs.requestRender,
            showWireframe,
            isSelected,
            true
          )
        : new THREE.MeshStandardMaterial({
            color: new THREE.Color(item.color),
            roughness: item.roughness,
            metalness: item.metalness,
            wireframe: showWireframe,
            side: THREE.DoubleSide,
            emissive: isSelected ? new THREE.Color(0xf3efe6) : new THREE.Color(0x000000),
            emissiveIntensity: isSelected ? 0.12 : 0,
          });
      assignedMats.add(mat);
      mesh.material = mat;
      mesh.userData.materialId = linkedSlot?.id;
    });

    oldMats.forEach((m) => {
      if (!assignedMats.has(m)) m.dispose();
    });
    threeMaterials.forEach((m) => {
      if (!assignedMats.has(m)) m.dispose();
    });
    if (!assignedMats.has(newFallback)) {
      newFallback.dispose();
    }

    refs.requestRender();
  }, [materials, model, attachments, selection, showWireframe, rebuildTick]);

  // 4. Lightweight Selection, Bone Highlight, Gizmo & Skeleton Visibility Sync
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;

    refs.skeletonGroup.visible = showSkeleton;
    refs.bonePickables.forEach((jointMesh) => {
      const isSelected = jointMesh.userData.boneName === selectedBoneName;
      jointMesh.scale.setScalar(isSelected ? 0.022 : 0.014);
      (jointMesh.material as THREE.MeshBasicMaterial).color.setHex(
        isSelected ? 0xf3efe6 : 0x94a3b8
      );
    });

    refs.transform.setMode(gizmoMode);
    if (toolMode === 'gizmo') {
      refs.brushCursor.visible = false;
      if (!refs.transform.dragging) {
        let targetObj: THREE.Object3D | null = null;
        if (selection?.kind === 'attachment') {
          targetObj = refs.attachmentMeshes.get(selection.id) ?? null;
        } else if (selection?.kind === 'mesh') {
          targetObj = refs.characterMeshes.get(selection.id) ?? null;
        }
        if (targetObj) {
          if (refs.transform.object !== targetObj) {
            refs.transform.attach(targetObj);
          }
        } else {
          refs.transform.detach();
        }
      }
    } else if (!refs.transform.dragging) {
      refs.transform.detach();
    }

    refs.requestRender();
  }, [selection, selectedBoneName, gizmoMode, toolMode, showSkeleton, model, attachments, rebuildTick]);

  // Continuous Walk Animation Loop (lightweight in-place buffer update without mesh teardown)
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs || !model || posePreset !== 'walk' || model.bones.length === 0) return;

    let stopped = false;
    let rafId = 0;
    let timerId = 0;
    const startMs = performance.now();

    const step = () => {
      if (stopped || !sceneRefs.current) return;
      const t = (performance.now() - startMs) / 1000;
      const curRefs = sceneRefs.current;
      const curModel = latestPropsRef.current.model;
      if (!curModel) return;

      const poseRes = computePosedBoneTransforms(
        curModel.bones,
        'walk',
        t,
        curRefs.basisForward,
        curRefs.basisLeft
      );
      curRefs.boneWorldMats = poseRes.boneWorldMats;

      // Update character meshes in place
      curRefs.characterMeshes.forEach((threeMesh) => {
        const src = threeMesh.userData.sourceMesh as ParsedSourceMesh | undefined;
        const pivot = threeMesh.userData.pivot as [number, number, number] | undefined;
        if (!src || !pivot) return;
        const skinned = applyCpuSkinningToBuffers(
          src.positions,
          src.normals,
          src.skinIndices,
          src.skinWeights,
          poseRes.skinMatrices,
          src.inflateOffset ?? 0,
          src.vertexOffsets,
          true
        );
        const posAttr = threeMesh.geometry.getAttribute('position') as THREE.BufferAttribute;
        const normAttr = threeMesh.geometry.getAttribute('normal') as THREE.BufferAttribute;
        const arr = posAttr.array as Float32Array;
        const [cx, cy, cz] = pivot;
        for (let p = 0; p < arr.length; p += 3) {
          arr[p] = skinned.positions[p] - cx;
          arr[p + 1] = skinned.positions[p + 1] - cy;
          arr[p + 2] = skinned.positions[p + 2] - cz;
        }
        posAttr.needsUpdate = true;
        (normAttr.array as Float32Array).set(skinned.normals);
        normAttr.needsUpdate = true;
      });

      // Update skeleton joint spheres & lines
      const posVec = new THREE.Vector3();
      const parentVec = new THREE.Vector3();
      curRefs.bonePickables.forEach((jointMesh) => {
        const bId = jointMesh.userData.boneId as number;
        const mat = poseRes.boneWorldMats.get(bId);
        if (mat) {
          posVec.setFromMatrixPosition(mat);
          jointMesh.position.copy(posVec);
        }
      });
      if (curRefs.boneLineSegments) {
        const lineAttr = curRefs.boneLineSegments.geometry.getAttribute(
          'position'
        ) as THREE.BufferAttribute;
        const lArr = lineAttr.array as Float32Array;
        let ptr = 0;
        curModel.bones.forEach((b) => {
          if (b.parentId >= 0 && poseRes.boneWorldMats.has(b.id) && poseRes.boneWorldMats.has(b.parentId)) {
            parentVec.setFromMatrixPosition(poseRes.boneWorldMats.get(b.parentId)!);
            posVec.setFromMatrixPosition(poseRes.boneWorldMats.get(b.id)!);
            lArr[ptr++] = parentVec.x;
            lArr[ptr++] = parentVec.y;
            lArr[ptr++] = parentVec.z;
            lArr[ptr++] = posVec.x;
            lArr[ptr++] = posVec.y;
            lArr[ptr++] = posVec.z;
          }
        });
        lineAttr.needsUpdate = true;
      }

      // Update attachments along posed bones
      latestPropsRef.current.attachments.forEach((item) => {
        const attMesh = curRefs.attachmentMeshes.get(item.id);
        if (!attMesh) return;
        const bone = curModel.bones.find((b) => b.name === item.targetBoneName) ?? curModel.bones[0];
        const boneWorld = bone ? (poseRes.boneWorldMats.get(bone.id) ?? new THREE.Matrix4()) : new THREE.Matrix4();
        const localMat = new THREE.Matrix4().compose(
          new THREE.Vector3(...item.position),
          new THREE.Quaternion().setFromEuler(
            new THREE.Euler(
              THREE.MathUtils.degToRad(item.rotation[0]),
              THREE.MathUtils.degToRad(item.rotation[1]),
              THREE.MathUtils.degToRad(item.rotation[2])
            )
          ),
          new THREE.Vector3(
            Math.max(0.01, item.scale[0]),
            Math.max(0.01, item.scale[1]),
            Math.max(0.01, item.scale[2])
          )
        );
        const finalMat = boneWorld.clone().multiply(localMat);
        finalMat.decompose(attMesh.position, attMesh.quaternion, attMesh.scale);
      });

      curRefs.requestRender();

      if (curRefs.isSoftwareGl) {
        timerId = window.setTimeout(step, 90);
      } else {
        rafId = requestAnimationFrame(step);
      }
    };

    if (refs.isSoftwareGl) {
      timerId = window.setTimeout(step, 90);
    } else {
      rafId = requestAnimationFrame(step);
    }

    return () => {
      stopped = true;
      cancelAnimationFrame(rafId);
      clearTimeout(timerId);
    };
  }, [model, posePreset]);

  // Smooth Camera Preset Transitions
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs || cameraTrigger === 0) return;
    const preset = CAMERA_PRESETS[cameraPreset];
    refs.camTargetPos = new THREE.Vector3(...preset.pos);
    refs.camTargetLook = new THREE.Vector3(...preset.target);
    refs.requestRender();
  }, [cameraPreset, cameraTrigger]);

  // Auto-frame Camera to Loaded Model / Standalone Prop Bounds
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs || !model || focusTrigger === 0) return;
    refs.rigRootGroup.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(refs.rigRootGroup);
    if (box.isEmpty()) return;
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(size);
    const maxDim = Math.max(size.x, size.y, size.z, 0.2);
    const dist = Math.max(0.35, Math.min(8.5, maxDim * 1.9));
    const dir = new THREE.Vector3(0.55, 0.25, 0.85).normalize();
    refs.camTargetLook = center;
    refs.camTargetPos = center.clone().addScaledVector(dir, dist);
    refs.requestRender();
  }, [focusTrigger]);

  // Sync Studio Light Rig, Exposure, ToneMapping & Backdrop Preview
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;

    if (refs.studioLightsGroup) {
      refs.scene.remove(refs.studioLightsGroup);
      disposeGroupLights(refs.studioLightsGroup);
      refs.studioLightsGroup = null;
    }

    const useStudioLights = Boolean(studioSettings && (previewStudioMode || studioSettings.syncViewportLights));
    if (useStudioLights && studioSettings) {
      refs.defaultLightsGroup.visible = false;
      const rigGroup = buildStudioLightRigGroup(studioSettings.lightRig, refs.isSoftwareGl);
      refs.scene.add(rigGroup);
      refs.studioLightsGroup = rigGroup;
      refs.renderer.toneMapping = mapToneMapping(studioSettings.toneMapping);
      refs.renderer.toneMappingExposure = studioSettings.exposure;
    } else {
      refs.defaultLightsGroup.visible = true;
      refs.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      refs.renderer.toneMappingExposure = 1.1;
    }

    if (previewStudioMode && studioSettings) {
      refs.camera.fov = studioSettings.fovDeg;
      refs.camera.updateProjectionMatrix();
      refs.shadowPlane.visible = studioSettings.showFloorShadow;
      if (studioSettings.backdrop === 'bone_white') {
        refs.scene.background = new THREE.Color(0xefebe0);
        refs.scene.fog = new THREE.FogExp2(0xefebe0, 0.02);
      } else if (studioSettings.backdrop === 'cyclorama') {
        refs.scene.background = new THREE.Color(0x141418);
        refs.scene.fog = new THREE.FogExp2(0x141418, 0.04);
      } else {
        refs.scene.background = new THREE.Color(0x08080a);
        refs.scene.fog = new THREE.FogExp2(0x08080a, 0.055);
      }
    } else {
      refs.camera.fov = 42;
      refs.camera.updateProjectionMatrix();
      refs.shadowPlane.visible = true;
      refs.scene.background = new THREE.Color(0x08080a);
      refs.scene.fog = new THREE.FogExp2(0x08080a, 0.055);
    }

    refs.requestRender();
  }, [studioSettings, previewStudioMode]);

  // Smooth Turntable Rotation Loop when enabled in Studio Render
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs || !model || !studioSettings?.turntableSpin) return;

    let stopped = false;
    let rafId = 0;
    let timerId = 0;
    let lastMs = performance.now();

    const spinStep = () => {
      if (stopped || !sceneRefs.current) return;
      const now = performance.now();
      const dt = Math.min((now - lastMs) / 1000, 0.08);
      lastMs = now;
      sceneRefs.current.rigRootGroup.rotation.y += dt * 0.72;
      sceneRefs.current.requestRender();
      if (sceneRefs.current.isSoftwareGl) {
        timerId = window.setTimeout(spinStep, 90);
      } else {
        rafId = requestAnimationFrame(spinStep);
      }
    };

    if (refs.isSoftwareGl) timerId = window.setTimeout(spinStep, 90);
    else rafId = requestAnimationFrame(spinStep);

    return () => {
      stopped = true;
      cancelAnimationFrame(rafId);
      clearTimeout(timerId);
    };
  }, [model, studioSettings?.turntableSpin]);

  // Imperative GPU High-Resolution Render & Contact Sheet Handle
  useImperativeHandle(
    ref,
    () => ({
      getGpuInfo: () => queryWebGLGpuInfo(sceneRefs.current?.renderer),

      captureGpuRender: async (settings: StudioRenderSettings): Promise<string> => {
        const refs = sceneRefs.current;
        const container = mountRef.current;
        if (!refs || !container) {
          throw new Error('3D WebGL sahnesi hazır değil.');
        }

        const gpu = queryWebGLGpuInfo(refs.renderer);
        const resSpec = RESOLUTION_MAP[settings.resolution];
        const maxDim = Math.min(gpu.maxTextureSize, 4096);
        const targetW = Math.min(resSpec.width, maxDim);
        const targetH = Math.min(resSpec.height, maxDim);

        const prevW = Math.max(container.clientWidth, 320);
        const prevH = Math.max(container.clientHeight, 320);
        const prevPixelRatio = refs.renderer.getPixelRatio();
        const prevFov = refs.camera.fov;
        const prevAspect = refs.camera.aspect;
        const prevBg = refs.scene.background;
        const prevFog = refs.scene.fog;
        const prevTone = refs.renderer.toneMapping;
        const prevExp = refs.renderer.toneMappingExposure;
        const prevGridVis = refs.grid.visible;
        const prevSkelVis = refs.skeletonGroup.visible;
        const prevBrushVis = refs.brushCursor.visible;
        const prevShadowVis = refs.shadowPlane.visible;
        const prevDefaultLightsVis = refs.defaultLightsGroup.visible;
        const prevStudioLightsVis = refs.studioLightsGroup?.visible ?? true;
        const prevTransformHelper = refs.transform.getHelper();
        const prevHelperVis = prevTransformHelper.visible;
        const prevClearColor = new THREE.Color();
        refs.renderer.getClearColor(prevClearColor);
        const prevClearAlpha = refs.renderer.getClearAlpha();

        const captureRig = buildStudioLightRigGroup(settings.lightRig, refs.isSoftwareGl);

        try {
          refs.grid.visible = false;
          refs.skeletonGroup.visible = false;
          refs.brushCursor.visible = false;
          prevTransformHelper.visible = false;
          refs.shadowPlane.visible =
            settings.showFloorShadow && settings.backdrop !== 'transparent';

          refs.defaultLightsGroup.visible = false;
          if (refs.studioLightsGroup) refs.studioLightsGroup.visible = false;
          refs.scene.add(captureRig);

          refs.scene.fog = null;
          if (settings.backdrop === 'transparent') {
            refs.scene.background = null;
            refs.renderer.setClearColor(0x000000, 0);
          } else if (settings.backdrop === 'bone_white') {
            refs.scene.background = new THREE.Color(0xefebe0);
          } else if (settings.backdrop === 'cyclorama') {
            refs.scene.background = new THREE.Color(0x141418);
          } else {
            refs.scene.background = new THREE.Color(0x08080a);
          }

          refs.renderer.toneMapping = mapToneMapping(settings.toneMapping);
          refs.renderer.toneMappingExposure = settings.exposure;

          refs.camera.fov = settings.fovDeg;
          refs.camera.aspect = targetW / targetH;
          refs.camera.updateProjectionMatrix();

          refs.renderer.setPixelRatio(1);
          refs.renderer.setSize(targetW, targetH, false);
          refs.renderer.render(refs.scene, refs.camera);

          return refs.renderer.domElement.toDataURL('image/png');
        } finally {
          refs.scene.remove(captureRig);
          disposeGroupLights(captureRig);

          refs.grid.visible = prevGridVis;
          refs.skeletonGroup.visible = prevSkelVis;
          refs.brushCursor.visible = prevBrushVis;
          prevTransformHelper.visible = prevHelperVis;
          refs.shadowPlane.visible = prevShadowVis;
          refs.defaultLightsGroup.visible = prevDefaultLightsVis;
          if (refs.studioLightsGroup) refs.studioLightsGroup.visible = prevStudioLightsVis;

          refs.scene.background = prevBg;
          refs.scene.fog = prevFog;
          refs.renderer.setClearColor(prevClearColor, prevClearAlpha);
          refs.renderer.toneMapping = prevTone;
          refs.renderer.toneMappingExposure = prevExp;

          refs.camera.fov = prevFov;
          refs.camera.aspect = prevAspect;
          refs.camera.updateProjectionMatrix();

          refs.renderer.setPixelRatio(prevPixelRatio);
          refs.renderer.setSize(prevW, prevH, false);
          refs.requestRender();
        }
      },

      captureContactSheet: async (settings: StudioRenderSettings): Promise<string> => {
        const refs = sceneRefs.current;
        const container = mountRef.current;
        if (!refs || !container) {
          throw new Error('3D WebGL sahnesi hazır değil.');
        }

        const tileSize = 900;
        const sheet = document.createElement('canvas');
        sheet.width = tileSize * 2;
        sheet.height = tileSize * 2;
        const ctx = sheet.getContext('2d')!;
        const isBoneBg = settings.backdrop === 'bone_white';
        ctx.fillStyle = isBoneBg ? '#EFEBE0' : '#08080A';
        ctx.fillRect(0, 0, sheet.width, sheet.height);

        const prevW = Math.max(container.clientWidth, 320);
        const prevH = Math.max(container.clientHeight, 320);
        const prevPixelRatio = refs.renderer.getPixelRatio();
        const prevFov = refs.camera.fov;
        const prevAspect = refs.camera.aspect;
        const prevCamPos = refs.camera.position.clone();
        const prevCamQuat = refs.camera.quaternion.clone();
        const prevBg = refs.scene.background;
        const prevFog = refs.scene.fog;
        const prevTone = refs.renderer.toneMapping;
        const prevExp = refs.renderer.toneMappingExposure;
        const prevGridVis = refs.grid.visible;
        const prevSkelVis = refs.skeletonGroup.visible;
        const prevBrushVis = refs.brushCursor.visible;
        const prevShadowVis = refs.shadowPlane.visible;
        const prevDefaultLightsVis = refs.defaultLightsGroup.visible;
        const prevStudioLightsVis = refs.studioLightsGroup?.visible ?? true;
        const prevTransformHelper = refs.transform.getHelper();
        const prevHelperVis = prevTransformHelper.visible;
        const captureRig = buildStudioLightRigGroup(settings.lightRig, refs.isSoftwareGl);

        try {
          refs.rigRootGroup.updateMatrixWorld(true);
          const box = new THREE.Box3().setFromObject(refs.rigRootGroup);
          const center = new THREE.Vector3(0, 0.96, 0);
          let dist = 2.35;
          if (!box.isEmpty()) {
            const size = new THREE.Vector3();
            box.getCenter(center);
            box.getSize(size);
            const maxDim = Math.max(size.x, size.y, size.z, 0.35);
            dist = Math.max(0.55, Math.min(7.5, maxDim * 1.78));
          }

          refs.grid.visible = false;
          refs.skeletonGroup.visible = false;
          refs.brushCursor.visible = false;
          prevTransformHelper.visible = false;
          refs.shadowPlane.visible = settings.showFloorShadow;
          refs.defaultLightsGroup.visible = false;
          if (refs.studioLightsGroup) refs.studioLightsGroup.visible = false;
          refs.scene.add(captureRig);

          refs.scene.fog = null;
          refs.scene.background = new THREE.Color(
            isBoneBg ? 0xefebe0 : settings.backdrop === 'cyclorama' ? 0x141418 : 0x08080a
          );
          refs.renderer.toneMapping = mapToneMapping(settings.toneMapping);
          refs.renderer.toneMappingExposure = settings.exposure;
          refs.camera.fov = settings.fovDeg;
          refs.camera.aspect = 1;
          refs.camera.updateProjectionMatrix();
          refs.renderer.setPixelRatio(1);
          refs.renderer.setSize(tileSize, tileSize, false);

          const views: { label: string; dir: THREE.Vector3; x: number; y: number }[] = [
            { label: '01 · ÖN GÖRÜNÜM', dir: new THREE.Vector3(0, 0.1, 1), x: 0, y: 0 },
            { label: '02 · 3/4 STÜDYO', dir: new THREE.Vector3(0.68, 0.22, 0.72), x: tileSize, y: 0 },
            { label: '03 · YAN PROFİL', dir: new THREE.Vector3(1, 0.08, 0), x: 0, y: tileSize },
            { label: '04 · ARKA DETAY', dir: new THREE.Vector3(0, 0.14, -1), x: tileSize, y: tileSize },
          ];

          for (const v of views) {
            refs.camera.position.copy(center).addScaledVector(v.dir.normalize(), dist);
            refs.camera.lookAt(center);
            refs.camera.updateMatrixWorld(true);
            refs.renderer.render(refs.scene, refs.camera);
            ctx.drawImage(refs.renderer.domElement, v.x, v.y, tileSize, tileSize);

            ctx.fillStyle = isBoneBg ? 'rgba(8,8,10,0.68)' : 'rgba(243,239,230,0.72)';
            ctx.font = '600 22px "JetBrains Mono", monospace';
            ctx.fillText(v.label, v.x + 28, v.y + tileSize - 28);
          }

          ctx.strokeStyle = isBoneBg ? 'rgba(8,8,10,0.14)' : 'rgba(243,239,230,0.12)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(tileSize, 0);
          ctx.lineTo(tileSize, tileSize * 2);
          ctx.moveTo(0, tileSize);
          ctx.lineTo(tileSize * 2, tileSize);
          ctx.stroke();

          return sheet.toDataURL('image/png');
        } finally {
          refs.scene.remove(captureRig);
          disposeGroupLights(captureRig);
          refs.grid.visible = prevGridVis;
          refs.skeletonGroup.visible = prevSkelVis;
          refs.brushCursor.visible = prevBrushVis;
          prevTransformHelper.visible = prevHelperVis;
          refs.shadowPlane.visible = prevShadowVis;
          refs.defaultLightsGroup.visible = prevDefaultLightsVis;
          if (refs.studioLightsGroup) refs.studioLightsGroup.visible = prevStudioLightsVis;
          refs.scene.background = prevBg;
          refs.scene.fog = prevFog;
          refs.renderer.toneMapping = prevTone;
          refs.renderer.toneMappingExposure = prevExp;
          refs.camera.fov = prevFov;
          refs.camera.aspect = prevAspect;
          refs.camera.position.copy(prevCamPos);
          refs.camera.quaternion.copy(prevCamQuat);
          refs.camera.updateProjectionMatrix();
          refs.renderer.setPixelRatio(prevPixelRatio);
          refs.renderer.setSize(prevW, prevH, false);
          refs.requestRender();
        }
      },
    }),
    []
  );

  return (
    <div
      className="relative w-full h-full overflow-hidden bg-[#08080A] select-none"
      style={{ cursor: toolMode === 'gizmo' ? 'grab' : 'crosshair' }}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragOver(false);
        onDropDataTransfer(e.dataTransfer);
      }}
    >
      <div ref={mountRef} className="w-full h-full" />

      {contextLost && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#08080A] text-sm text-[#DFD9CC]">
          WebGL bağlamı yeniden başlatılıyor...
        </div>
      )}

      {!model && !isDragOver && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
          <div className="pointer-events-auto max-w-lg rounded-xl border border-[#26262E] bg-[#0D0D10] p-6 text-center shadow-2xl">
            <h2 className="font-display text-base font-semibold text-[#F3EFE6]">
              Boş Atölye — Modelini veya Parçanı Buraya Bırak
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-[#9A9890]">
              İster tam GMod addon paketini (<span className="font-mono text-[#DFD9CC]">.mdl + .vtf/.vmt</span>),
              ister sadece bakmak / parça ayıklamak için indirdiğin{' '}
              <span className="font-mono text-[#F3EFE6]">.smd / .fbx / .glb / .obj / .dae</span> dosyalarını
              ve dokularını (<span className="font-mono text-[#DFD9CC]">.png/.tga/.vtf</span>) sürükle;
              görüntüle, boya, kıyafet aktar, GPU render al ve paketle.
            </p>
            <div className="mt-4 flex items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={onRequestUploadFiles}
                className="flex items-center gap-1.5 rounded-lg bg-[#F3EFE6] px-4 py-2 text-xs font-semibold text-[#08080A] transition-colors hover:bg-[#DFD9CC] whitespace-nowrap"
              >
                <FolderUp className="h-3.5 w-3.5" />
                <span>ZIP / Dosya Seç</span>
              </button>
              <button
                type="button"
                onClick={onRequestUploadFolder}
                className="flex items-center gap-1.5 rounded-lg border border-[#2E2E38] bg-[#141418] px-4 py-2 text-xs font-medium text-[#F3EFE6] transition-colors hover:border-[#F3EFE6]/50 whitespace-nowrap"
              >
                <FolderOpen className="h-3.5 w-3.5 text-[#DFD9CC]" />
                <span>Klasör Seç</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {isDragOver && (
        <div className="pointer-events-none absolute inset-4 flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-[#F3EFE6] bg-[#08080A]/90 text-center">
          <p className="font-display text-base font-semibold text-[#F3EFE6]">
            Model Klasörünü, ZIP veya 3D Dosyaları Bırak
          </p>
          <p className="mt-1 text-xs text-[#9A9890]">
            .mdl / .smd / .fbx / .glb / .obj / .dae · .vtf / .vmt / .png / .tga otomatik okunur
          </p>
        </div>
      )}
    </div>
  );
});

