export type WorkspaceTab = 'parts' | 'paint' | 'materials' | 'rig_qc' | 'render';

export type ViewportToolMode =
  | 'gizmo'
  | 'paint'
  | 'decal'
  | 'erase_tri'
  | 'sculpt_inflate';

export type PosePreset =
  | 'bind'
  | 'tpose'
  | 'apose'
  | 'arms_up'
  | 'crouch'
  | 'walk';

export type DecalBlendMode = 'multiply' | 'source-over' | 'overlay';

export interface TextureDecalLayer {
  id: string;
  name: string;
  dataUrl: string;
  /** Normalized UV center (0..1, 0 = left/top in 2D image canvas) */
  u: number;
  v: number;
  /** Fraction of texture width (e.g. 0.18 = 18%) */
  scale: number;
  rotationDeg: number;
  opacity: number;
  blendMode: DecalBlendMode;
  visible: boolean;
}

export interface BrushSettings {
  color: string;
  sizePx: number;
  hardness: number; // 0..1
  opacity: number; // 0.05..1
  eraser: boolean;
  mirrorX?: boolean;
  meshBrushRadius: number; // in meters for 3D triangle eraser / sculpt
  sculptDirection: 1 | -1; // +1 inflate outward, -1 push inward
}

export interface SourceBone {
  id: number;
  name: string;
  parentId: number;
  /** Position in Three.js meters (local to parent) */
  position: [number, number, number];
  /** Quaternion [x, y, z, w] in Three.js space */
  quaternion: [number, number, number, number];
  /** Euler [x, y, z] in radians */
  euler: [number, number, number];
  /** Original Source position in inches */
  sourcePos: [number, number, number];
}

export interface BodygroupOption {
  index: number;
  name: string;
  isBlank: boolean;
  meshKeys: string[];
  triangleCount: number;
  vertexCount: number;
}

export interface BodygroupGroup {
  id: string;
  index: number;
  name: string;
  activeIndex: number;
  options: BodygroupOption[];
}

export interface SkinFamily {
  index: number;
  name: string;
  /** Maps base material index -> replacement material index */
  textureIndices: number[];
}

export interface MaterialSlot {
  id: string;
  name: string;
  basetexture: string;
  bumpmap?: string;
  bumpmapDataUrl?: string;
  bumpmapVtfBuffer?: Uint8Array;
  phongMaskDataUrl?: string;
  phongMaskVtfBuffer?: Uint8Array;
  selfillummask?: string;
  selfIllumDataUrl?: string;
  selfIllumVtfBuffer?: Uint8Array;
  detailTexture?: string;
  detailScale?: number;
  detailDataUrl?: string;
  detailVtfBuffer?: Uint8Array;
  color2: string;
  tintIntensity: number;
  brightness: number; // -0.5 .. 0.5
  contrast: number; // 0.5 .. 1.5
  saturation: number; // 0 .. 2.0
  phong: boolean;
  phongBoost: number;
  phongExponent: number;
  basemapAlphaPhongMask?: boolean;
  blendTintByBaseAlpha?: boolean;
  phongAlbedoTint?: boolean;
  rimlight: boolean;
  halflambert: boolean;
  nocull: boolean;
  translucent: boolean;
  alphatest: boolean;
  additive?: boolean;
  selfillum?: boolean;
  envmap: boolean;
  roughness: number;
  metalness: number;
  categoryTag?: 'face' | 'hair' | 'outfit' | 'general';
  previewDataUrl?: string;
  paintLayerDataUrl?: string;
  decals?: TextureDecalLayer[];
  vtfBuffer?: Uint8Array;
  sourceWidth?: number;
  sourceHeight?: number;
  sourceFormat?: string;
  originalVmt?: string;
}

export interface CustomMeshPayload {
  name: string;
  format: 'glb' | 'obj' | 'fbx' | 'dae' | 'smd' | 'mdl_part';
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices?: Uint32Array;
  triangleCount: number;
  /** Original bounding box before normalization (in Three.js meters) */
  rawCenter?: [number, number, number];
  rawSize?: [number, number, number];
  /** True if raw vertices were in character world coordinates rather than origin-centered */
  isWorldPosed?: boolean;
}

export interface MeshTransform {
  position: [number, number, number];
  rotation: [number, number, number]; // degrees
  scale: [number, number, number];
}

export interface AttachmentItem {
  id: string;
  name: string;
  targetBoneName: string;
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
  visible: boolean;
  color: string;
  roughness: number;
  metalness: number;
  materialId?: string;
  customMeshData: CustomMeshPayload;
  qcMode: 'merge_smd' | 'bodygroup';
  targetBodygroupName?: string;
  autoAlignedNote?: string;
}

export interface ParsedSourceMesh {
  id: string;
  name: string;
  bodypartName: string;
  materialIndex: number;
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
  skinIndices: Uint16Array;
  skinWeights: Float32Array;
  visible?: boolean;
  transform?: MeshTransform;
  /** Triangle indices (0..triCount-1) hidden to solve body clipping (reversible) */
  hiddenTriangles?: number[];
  /** Uniform surface inflation offset in meters along vertex normals */
  inflateOffset?: number;
  /** Per-vertex sculpted displacement in meters */
  vertexOffsets?: Float32Array;
}

export interface ParsedSourceModel {
  sourceType: 'source_mdl' | 'source_smd' | 'custom_mesh';
  isStandaloneViewer?: boolean;
  modelName: string;
  internalPath: string;
  mdlVersion?: number;
  checksum?: number;
  bones: SourceBone[];
  cdMaterials: string[];
  textureNames: string[];
  bodygroups: BodygroupGroup[];
  skinFamilies: SkinFamily[];
  activeSkinIndex: number;
  meshes: ParsedSourceMesh[];
  warnings: string[];
  rawFiles: Record<string, Uint8Array>;
}

export type HogwartsHouse =
  | ''
  | 'gryffindor'
  | 'slytherin'
  | 'ravenclaw'
  | 'hufflepuff'
  | 'auror'
  | 'professor'
  | 'dark'
  | 'neutral';

export interface AddonExportConfig {
  addonTitle: string;
  modelId: string;
  modelNamespace: string;
  displayName: string;
  cArmsModel: string;
  author: string;
  workshopId: string;
  fastDlMode: 'resource_file' | 'workshop' | 'none';
  gamemodePreset: 'sandbox' | 'hogwartsrp' | 'darkrp';
  hogwartsHouse: HogwartsHouse;
  hogwartsRank: string;
  hogwartsModelScale: number;
  hogwartsMaxHealth: number;
  hogwartsArmor: number;
  hogwartsRunSpeed: number;
  darkrpEnabled: boolean;
  darkrpTeam: string;
  darkrpJobName: string;
  darkrpCommand: string;
  darkrpSalary: number;
  darkrpCategory: string;
  darkrpColor: string;
  darkrpMax: number;
  darkrpWeapons: string;
  darkrpDescription: string;
  importedLuaSnippets?: string[];
  qcSurfaceProp?: string;
  qcAnimPreset?: 'male' | 'female' | 'citizen';
  qcIncludeEyeAttachments?: boolean;
  qcIncludeHandAttachments?: boolean;
  qcCustomLines?: string;
  qcIncludeOriginalMdlBinaries?: boolean;
}

export type CameraPreset = 'front' | 'threequarter' | 'side' | 'back' | 'head' | 'torso';
export type GizmoMode = 'translate' | 'rotate' | 'scale';
export type SelectionTarget =
  | { kind: 'mesh'; id: string }
  | { kind: 'attachment'; id: string }
  | null;

export type StudioLightRig = 'three_point' | 'dramatic_rim' | 'softbox' | 'clay_check';
export type StudioBackdropMode = 'obsidian' | 'bone_white' | 'cyclorama' | 'transparent';
export type StudioResolutionPreset = '1080p' | '2k' | '4k' | 'square' | 'spawnicon';
export type StudioToneMappingMode = 'aces' | 'agx' | 'neutral';

export interface StudioRenderSettings {
  lightRig: StudioLightRig;
  backdrop: StudioBackdropMode;
  resolution: StudioResolutionPreset;
  fovDeg: number;
  exposure: number;
  toneMapping: StudioToneMappingMode;
  showFloorShadow: boolean;
  syncViewportLights: boolean;
  turntableSpin: boolean;
}

export interface GpuDeviceInfo {
  rendererName: string;
  vendorName: string;
  isHardwareGpu: boolean;
  maxTextureSize: number;
  maxAnisotropy: number;
  webglVersion: 'WebGL2' | 'WebGL1';
}

export interface ModelOptimizationReport {
  totalTriangles: number;
  hiddenMeshCount: number;
  oversizedTextureCount: number;
  nonPow2TextureCount: number;
  missingTextureCount: number;
  estimatedVramMb: number;
  studiomdlLimitPct: number;
}

