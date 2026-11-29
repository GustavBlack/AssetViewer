// 0.5.1: the viewport's postprocessing chain.
//
//   scene render (4x MSAA, half-float) -> ambient occlusion -> bloom -> output
//
// The composer is always in the path; the AO and bloom toggles only enable or
// disable their pass, so antialiasing and tone mapping take the same route
// either way.
//
// Output has two paths, chosen each frame from what scene.background is:
//
//  - A solid colour: the scene is rendered over a transparent clear, tone
//    mapped, and composited over the exact background colour. The background
//    is therefore not tone mapped and ignores exposure, exactly as when three
//    wrote it as the clear colour (before 0.5.1).
//  - A texture (the HDR environment shown as background): three's stock
//    OutputPass, unchanged.
//
// 0.6.0: a texture background can be blurred with a separable Gaussian
// (setBackgroundBlur). The background is then drawn on its own at quarter
// resolution, blurred, and composited under the scene by coverage through the
// solid-colour path's composite, tone mapped there. The asset itself is never
// blurred. ViewerApp's other blur method (three's backgroundBlurriness) needs
// nothing from this file.
//
// A scene that holds a Gaussian splat bypasses the chain and renders directly,
// as before 0.5.1: the splat shader writes display-ready colours, which an
// output pass would tone map and encode a second time.
import * as THREE from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js'
import { OutputShader } from 'three/addons/shaders/OutputShader.js'
import { LuminosityHighPassShader } from 'three/addons/shaders/LuminosityHighPassShader.js'

const MSAA_SAMPLES = 4

/** AO runs at half resolution: its cost is a second scene draw plus two
 *  full-screen passes, and the denoised result is low-frequency anyway. */
const AO_RESOLUTION_SCALE = 0.5
/** AO radius as a fraction of the scene's bounding-sphere radius. GTAO's
 *  radius is in world units and assets are never rescaled, so a fixed radius
 *  would be far too large for a millimetre part and invisible on a big scene. */
const AO_RADIUS_FRACTION = 0.1
/** Kept in three's default proportions to the radius (0.25 : 1 : 2). */
const AO_THICKNESS_PER_RADIUS = 4
const AO_DENOISE_DEPTH_PER_RADIUS = 8
/** Shipped AO strength; the Rendering panel's slider replaces it (0.6.0). */
export const DEFAULT_AO_INTENSITY = 0.85

/**
 * Bloom: highlights only. The threshold is in scene-linear values, before
 * exposure and tone mapping, and "highlight" has to mean brighter than a fully
 * lit white matte surface. Measured on a white matte asset at the default
 * lighting Intensity (1.2), that surface peaks between 1.8 and 7.7 depending on
 * the environment preset (0.5 with no environment), so a threshold of 1.0
 * makes every bright matte surface glow. The threshold therefore sits just
 * above the brightest preset and follows the Intensity slider.
 */
/** Shipped bloom strength; the Rendering panel's slider replaces it (0.6.0). */
export const DEFAULT_BLOOM_STRENGTH = 0.15
const BLOOM_RADIUS = 0.4
const BLOOM_THRESHOLD_PER_INTENSITY = 6.5
/** Below this Intensity the threshold stops falling. */
const BLOOM_MIN_INTENSITY = 0.25
/** The knee above the threshold, as a fraction of it: a soft start, not a hard cut. */
const BLOOM_KNEE = 0.5
/** A mirror reflection of a studio light can be 100x the threshold, and bloom
 *  scales with its input, so one hot pixel would throw a large white blob.
 *  What feeds the bloom is capped at this multiple of the threshold. */
const BLOOM_INPUT_CAP = 4

/** Gaussian background blur: resolution of the background copy (per axis). */
const BG_BLUR_RESOLUTION_SCALE = 0.25
/** Kernel: taps each side of the centre, and its sigma in taps. */
const BG_BLUR_RADIUS = 12
const BG_BLUR_SIGMA = 6
/** Horizontal + vertical rounds; the result's sigma grows by sqrt(rounds). */
const BG_BLUR_ROUNDS = 2
/** The blur's final sigma as a fraction of the viewport height, so the picture
 *  looks the same in a small window and in full screen. */
const BG_BLUR_SIGMA_OF_HEIGHT = 0.025

function gaussianWeights(radius: number, sigma: number): number[] {
  const weights: number[] = []
  let sum = 0
  for (let i = 0; i <= radius; i++) {
    const w = Math.exp(-(i * i) / (2 * sigma * sigma))
    weights.push(w)
    sum += i === 0 ? w : 2 * w
  }
  return weights.map((w) => w / sum)
}

const GAUSSIAN_BLUR_FRAGMENT = /* glsl */ `
  precision highp float;

  uniform sampler2D tDiffuse;
  uniform vec2 direction;
  uniform float weights[ ${BG_BLUR_RADIUS + 1} ];

  varying vec2 vUv;

  void main() {

    vec4 sum = texture2D( tDiffuse, vUv ) * weights[ 0 ];
    for ( int i = 1; i <= ${BG_BLUR_RADIUS}; i ++ ) {
      vec2 offset = direction * float( i );
      sum += ( texture2D( tDiffuse, vUv + offset ) + texture2D( tDiffuse, vUv - offset ) ) * weights[ i ];
    }
    gl_FragColor = sum;

  }
`

/**
 * three's LuminosityHighPassShader with the bright input capped (see
 * BLOOM_INPUT_CAP). Same uniforms, plus maxLuminance.
 */
const CAPPED_HIGH_PASS_FRAGMENT = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform vec3 defaultColor;
  uniform float defaultOpacity;
  uniform float luminosityThreshold;
  uniform float smoothWidth;
  uniform float maxLuminance;

  varying vec2 vUv;

  void main() {

    vec4 texel = texture2D( tDiffuse, vUv );
    float v = dot( texel.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
    vec4 outputColor = vec4( defaultColor.rgb, defaultOpacity );
    float alpha = smoothstep( luminosityThreshold, luminosityThreshold + smoothWidth, v );
    texel.rgb *= min( 1.0, maxLuminance / max( v, 1e-4 ) );
    gl_FragColor = mix( outputColor, texel, alpha );

  }
`

type Excluded = () => Iterable<THREE.Object3D | null | undefined>

/**
 * GTAO with three additions: objects the caller flags are hidden from its
 * normal/depth draw (the transform gizmo's meshes, which the override material
 * would otherwise write into the AO buffer); it sizes itself at half
 * resolution; and the shadow map is not re-rendered for its draw.
 */
class SceneAoPass extends GTAOPass {
  private readonly aoScene: THREE.Scene
  private readonly excluded: Excluded
  private readonly hidden: Array<[THREE.Object3D, boolean]> = []

  constructor(scene: THREE.Scene, camera: THREE.Camera, excluded: Excluded) {
    super(scene, camera)
    this.aoScene = scene
    this.excluded = excluded
    // Face normals from screen-space derivatives. Geometry without a normal
    // attribute (flat-shaded imports such as 3MF) would otherwise write NaN
    // normals here, and NaN occlusion blacks out the whole surface.
    this.normalMaterial.flatShading = true
  }

  override setSize(width: number, height: number): void {
    super.setSize(
      Math.max(1, Math.round(width * AO_RESOLUTION_SCALE)),
      Math.max(1, Math.round(height * AO_RESOLUTION_SCALE))
    )
  }

  /**
   * super hides points and lines and restores them from its own cache, which
   * only covers objects that are in the scene at that moment. An excluded
   * object may not be (a splat viewer is created before it is mounted), so
   * these are remembered and restored here rather than through that cache.
   */
  override overrideVisibility(): void {
    super.overrideVisibility()
    for (const object of this.excluded()) {
      if (!object) continue
      this.hidden.push([object, object.visible])
      object.visible = false
    }
  }

  override restoreVisibility(): void {
    super.restoreVisibility()
    for (const [object, visible] of this.hidden) object.visible = visible
    this.hidden.length = 0
  }

  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
    deltaTime: number,
    maskActive: boolean
  ): void {
    const shadowAutoUpdate = renderer.shadowMap.autoUpdate
    const background = this.aoScene.background
    renderer.shadowMap.autoUpdate = false
    this.aoScene.background = null
    try {
      super.render(renderer, writeBuffer, readBuffer, deltaTime, maskActive)
    } finally {
      this.aoScene.background = background
      renderer.shadowMap.autoUpdate = shadowAutoUpdate
    }
  }
}

/**
 * The output step for a solid background. Derived from three's OutputShader:
 * the same tone-mapping and colour-space chunks, selected by the same defines.
 *
 * The input is the scene over a transparent clear, i.e. premultiplied colour
 * plus coverage in alpha. Tone mapping the un-premultiplied colour and then
 * mixing over the background by alpha gives the same silhouette antialiasing
 * as before 0.5.1, when each MSAA sample was tone mapped before the resolve.
 * Bloom arrives as its own texture so that its glow can spill over the
 * background without the background itself being tone mapped.
 */
const BACKGROUND_COMPOSITE_FRAGMENT = /* glsl */ `
  precision highp float;

  uniform sampler2D tDiffuse;
  uniform sampler2D tBloom;
  uniform float bloomMix;
  uniform vec3 backgroundColor;
  uniform sampler2D tBackground;
  uniform float backgroundIsTexture;

  #include <tonemapping_pars_fragment>
  #include <colorspace_pars_fragment>

  varying vec2 vUv;

  vec3 toDisplay( vec3 color ) {

    #ifdef LINEAR_TONE_MAPPING
      color = LinearToneMapping( color );
    #elif defined( REINHARD_TONE_MAPPING )
      color = ReinhardToneMapping( color );
    #elif defined( CINEON_TONE_MAPPING )
      color = CineonToneMapping( color );
    #elif defined( ACES_FILMIC_TONE_MAPPING )
      color = ACESFilmicToneMapping( color );
    #elif defined( AGX_TONE_MAPPING )
      color = AgXToneMapping( color );
    #elif defined( NEUTRAL_TONE_MAPPING )
      color = NeutralToneMapping( color );
    #endif

    #ifdef SRGB_TRANSFER
      color = sRGBTransferOETF( vec4( color, 1.0 ) ).rgb;
    #endif

    return color;

  }

  void main() {

    vec4 scene = texture2D( tDiffuse, vUv );
    float coverage = clamp( scene.a, 0.0, 1.0 );
    vec3 foreground = coverage > 0.0 ? scene.rgb / coverage : vec3( 0.0 );

    vec3 foregroundDisplay;
    // A colour is already display-encoded; a (blurred) environment is scene-
    // linear and takes the same tone mapping as the scene, as on the stock path.
    vec3 backgroundDisplay = backgroundIsTexture > 0.5
      ? toDisplay( texture2D( tBackground, vUv ).rgb )
      : backgroundColor;

    if ( bloomMix > 0.0 ) {
      vec3 bloom = texture2D( tBloom, vUv ).rgb * bloomMix;
      foregroundDisplay = toDisplay( foreground + bloom );
      backgroundDisplay += toDisplay( bloom );
    } else {
      foregroundDisplay = toDisplay( foreground );
    }

    gl_FragColor = vec4( clamp( mix( backgroundDisplay, foregroundDisplay, coverage ), 0.0, 1.0 ), 1.0 );

  }
`

class BackgroundCompositePass extends Pass {
  bloomTexture: THREE.Texture | null = null
  bloomMix = 0

  private readonly uniforms = {
    tDiffuse: { value: null as THREE.Texture | null },
    tBloom: { value: null as THREE.Texture | null },
    bloomMix: { value: 0 },
    backgroundColor: { value: new THREE.Vector3() },
    tBackground: { value: null as THREE.Texture | null },
    backgroundIsTexture: { value: 0 },
    toneMappingExposure: { value: 1 },
  }
  private readonly material: THREE.RawShaderMaterial
  private readonly fsQuad: FullScreenQuad
  private readonly rgb = { r: 0, g: 0, b: 0 }
  private outputColorSpace: string | null = null
  private toneMapping: THREE.ToneMapping | null = null

  constructor() {
    super()
    this.material = new THREE.RawShaderMaterial({
      name: 'BackgroundCompositeShader',
      uniforms: this.uniforms,
      vertexShader: OutputShader.vertexShader,
      fragmentShader: BACKGROUND_COMPOSITE_FRAGMENT,
    })
    this.fsQuad = new FullScreenQuad(this.material)
  }

  /** The colour as it must appear on screen (display-encoded sRGB). */
  setBackground(color: THREE.Color | null): void {
    if (color) color.getRGB(this.rgb, THREE.SRGBColorSpace)
    else this.rgb.r = this.rgb.g = this.rgb.b = 0
    this.uniforms.backgroundColor.value.set(this.rgb.r, this.rgb.g, this.rgb.b)
    this.uniforms.tBackground.value = null
    this.uniforms.backgroundIsTexture.value = 0
  }

  /** A scene-linear background image (0.6.0: the blurred environment). */
  setBackgroundTexture(texture: THREE.Texture): void {
    this.uniforms.tBackground.value = texture
    this.uniforms.backgroundIsTexture.value = 1
  }

  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget
  ): void {
    this.uniforms.tDiffuse.value = readBuffer.texture
    this.uniforms.tBloom.value = this.bloomTexture
    this.uniforms.bloomMix.value = this.bloomTexture ? this.bloomMix : 0
    this.uniforms.toneMappingExposure.value = renderer.toneMappingExposure

    // Same define selection as three's OutputPass.
    if (this.outputColorSpace !== renderer.outputColorSpace || this.toneMapping !== renderer.toneMapping) {
      this.outputColorSpace = renderer.outputColorSpace
      this.toneMapping = renderer.toneMapping

      const defines: Record<string, string> = {}
      if (THREE.ColorManagement.getTransfer(this.outputColorSpace) === THREE.SRGBTransfer) {
        defines.SRGB_TRANSFER = ''
      }
      if (this.toneMapping === THREE.LinearToneMapping) defines.LINEAR_TONE_MAPPING = ''
      else if (this.toneMapping === THREE.ReinhardToneMapping) defines.REINHARD_TONE_MAPPING = ''
      else if (this.toneMapping === THREE.CineonToneMapping) defines.CINEON_TONE_MAPPING = ''
      else if (this.toneMapping === THREE.ACESFilmicToneMapping) defines.ACES_FILMIC_TONE_MAPPING = ''
      else if (this.toneMapping === THREE.AgXToneMapping) defines.AGX_TONE_MAPPING = ''
      else if (this.toneMapping === THREE.NeutralToneMapping) defines.NEUTRAL_TONE_MAPPING = ''

      this.material.defines = defines
      this.material.needsUpdate = true
    }

    if (this.renderToScreen) {
      renderer.setRenderTarget(null)
    } else {
      renderer.setRenderTarget(writeBuffer)
      if (this.clear) renderer.clear(renderer.autoClearColor, renderer.autoClearDepth, renderer.autoClearStencil)
    }
    this.fsQuad.render(renderer)
  }

  override dispose(): void {
    this.material.dispose()
    this.fsQuad.dispose()
  }
}

interface BloomHighPassUniforms {
  smoothWidth: { value: number }
  maxLuminance: { value: number }
}

export interface PostProcessingOptions {
  /** Objects to leave out of the AO pass (they may be null when absent). */
  aoExcluded: Excluded
  /** True while the scene must render directly, without the chain. */
  bypass: () => boolean
}

export class PostProcessing {
  private readonly renderer: THREE.WebGLRenderer
  private readonly scene: THREE.Scene
  private readonly camera: THREE.Camera
  private readonly bypass: () => boolean
  private readonly composer: EffectComposer
  private readonly aoPass: SceneAoPass
  private readonly bloomPass: UnrealBloomPass
  private readonly stockOutput: OutputPass
  private readonly compositeOutput: BackgroundCompositePass
  /** The bloom pass's own additive blend; switched off on the composite path. */
  private readonly bloomBlendOpacity: { value: number }
  private readonly bloomHighPass: BloomHighPassUniforms

  private aoEnabled = false
  private aoSuppressed = false
  private pixelRatio: number

  // 0.6.0: Gaussian background blur (see the header).
  private backgroundBlur = false
  private readonly bgScene = new THREE.Scene()
  private readonly bgTargets: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget]
  private readonly blurUniforms = {
    tDiffuse: { value: null as THREE.Texture | null },
    direction: { value: new THREE.Vector2() },
    weights: { value: gaussianWeights(BG_BLUR_RADIUS, BG_BLUR_SIGMA) },
  }
  private readonly blurMaterial: THREE.RawShaderMaterial
  private readonly blurQuad: FullScreenQuad

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    options: PostProcessingOptions
  ) {
    this.renderer = renderer
    this.scene = scene
    this.camera = camera
    this.bypass = options.bypass

    const size = renderer.getSize(new THREE.Vector2())
    const pixelRatio = renderer.getPixelRatio()

    // A caller-supplied target keeps MSAA: the composer's own default has none.
    // The composer takes a supplied target's size as its CSS size, so the
    // target is created at CSS size and setPixelRatio() then scales both
    // buffers, before any pass is added and sized from them.
    const target = new THREE.WebGLRenderTarget(Math.max(1, size.x), Math.max(1, size.y), {
      type: THREE.HalfFloatType,
      samples: MSAA_SAMPLES,
    })
    target.texture.name = 'PostProcessing.rt1'
    this.composer = new EffectComposer(renderer, target)
    this.pixelRatio = pixelRatio
    this.composer.setPixelRatio(pixelRatio)

    // Transparent clear: alpha then carries coverage for the composite path.
    // With a texture background three draws the background over the clear.
    const renderPass = new RenderPass(scene, camera, null, new THREE.Color(0x000000), 0)

    this.aoPass = new SceneAoPass(scene, camera, options.aoExcluded)
    this.aoPass.blendIntensity = DEFAULT_AO_INTENSITY

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(size.x, size.y),
      DEFAULT_BLOOM_STRENGTH,
      BLOOM_RADIUS,
      BLOOM_THRESHOLD_PER_INTENSITY
    )
    this.bloomBlendOpacity = (this.bloomPass.copyUniforms as { opacity: { value: number } }).opacity
    this.bloomHighPass = this.bloomPass.highPassUniforms as BloomHighPassUniforms
    this.bloomHighPass.maxLuminance = { value: BLOOM_THRESHOLD_PER_INTENSITY * BLOOM_INPUT_CAP }
    this.bloomPass.materialHighPassFilter.dispose()
    this.bloomPass.materialHighPassFilter = new THREE.ShaderMaterial({
      name: 'CappedLuminosityHighPass',
      uniforms: this.bloomHighPass as unknown as { [uniform: string]: THREE.IUniform },
      vertexShader: LuminosityHighPassShader.vertexShader,
      fragmentShader: CAPPED_HIGH_PASS_FRAGMENT,
    })
    this.setLightingIntensity(1)

    this.stockOutput = new OutputPass()
    this.compositeOutput = new BackgroundCompositePass()

    const bgTarget = (): THREE.WebGLRenderTarget => {
      const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false })
      rt.texture.name = 'PostProcessing.backgroundBlur'
      return rt
    }
    this.bgTargets = [bgTarget(), bgTarget()]
    this.blurMaterial = new THREE.RawShaderMaterial({
      name: 'BackgroundGaussianBlur',
      uniforms: this.blurUniforms,
      vertexShader: OutputShader.vertexShader,
      fragmentShader: GAUSSIAN_BLUR_FRAGMENT,
    })
    this.blurQuad = new FullScreenQuad(this.blurMaterial)
    this.sizeBlurTargets(size.x, size.y)

    this.composer.addPass(renderPass)
    this.composer.addPass(this.aoPass)
    this.composer.addPass(this.bloomPass)
    this.composer.addPass(this.stockOutput)
    this.composer.addPass(this.compositeOutput)
  }

  render(): void {
    const scene = this.scene
    if (this.bypass()) {
      this.renderer.setRenderTarget(null)
      this.renderer.render(scene, this.camera)
      return
    }

    const background = scene.background
    const solid = background === null || (background as THREE.Color).isColor === true
    // A blurred texture background also goes through the composite: it is
    // drawn and blurred apart from the scene, then put underneath it.
    const blurred = !solid && this.backgroundBlur
    const composite = solid || blurred

    this.aoPass.enabled = this.aoEnabled && !this.aoSuppressed
    this.stockOutput.enabled = !composite
    this.compositeOutput.enabled = composite
    // On the composite path the bloom pass must not write into the scene
    // buffer (its additive blend also adds alpha); the composite samples the
    // bloom texture itself. On the stock path it blends as usual.
    this.bloomBlendOpacity.value = composite ? 0 : 1

    if (!composite) {
      this.composer.render()
      return
    }

    if (blurred) {
      this.compositeOutput.setBackgroundTexture(this.renderBlurredBackground(background as THREE.Texture))
    } else {
      this.compositeOutput.setBackground(background as THREE.Color | null)
    }
    this.compositeOutput.bloomTexture = this.bloomPass.renderTargetsHorizontal[0].texture
    this.compositeOutput.bloomMix = this.bloomPass.enabled ? 1 : 0
    scene.background = null
    try {
      this.composer.render()
    } finally {
      scene.background = background
    }
  }

  /**
   * Draw the background alone (same camera, intensity and rotation as the
   * scene) into a quarter-resolution target and blur it there. Returns the
   * blurred, scene-linear texture.
   */
  private renderBlurredBackground(background: THREE.Texture): THREE.Texture {
    const renderer = this.renderer
    const [a, b] = this.bgTargets
    this.bgScene.background = background
    this.bgScene.backgroundIntensity = this.scene.backgroundIntensity
    this.bgScene.backgroundRotation.copy(this.scene.backgroundRotation)

    const previous = renderer.getRenderTarget()
    renderer.setRenderTarget(a)
    renderer.render(this.bgScene, this.camera)
    // Tap spacing in texels: the kernel's sigma (in taps) stretched to the
    // wanted sigma in texels, shared out over the rounds.
    const sigmaTexels = Math.max(BG_BLUR_SIGMA, BG_BLUR_SIGMA_OF_HEIGHT * a.height)
    const spacing = sigmaTexels / (BG_BLUR_SIGMA * Math.sqrt(BG_BLUR_ROUNDS))
    for (let round = 0; round < BG_BLUR_ROUNDS; round++) {
      this.blurUniforms.tDiffuse.value = a.texture
      this.blurUniforms.direction.value.set(spacing / a.width, 0)
      renderer.setRenderTarget(b)
      this.blurQuad.render(renderer)
      this.blurUniforms.tDiffuse.value = b.texture
      this.blurUniforms.direction.value.set(0, spacing / a.height)
      renderer.setRenderTarget(a)
      this.blurQuad.render(renderer)
    }
    renderer.setRenderTarget(previous)
    return a.texture
  }

  private sizeBlurTargets(width: number, height: number): void {
    const scale = this.pixelRatio * BG_BLUR_RESOLUTION_SCALE
    const w = Math.max(1, Math.round(width * scale))
    const h = Math.max(1, Math.round(height * scale))
    for (const target of this.bgTargets) target.setSize(w, h)
  }

  /** CSS pixel size; the composer applies the renderer's pixel ratio. */
  setSize(width: number, height: number): void {
    const pixelRatio = this.renderer.getPixelRatio()
    if (pixelRatio !== this.pixelRatio) {
      this.pixelRatio = pixelRatio
      this.composer.setPixelRatio(pixelRatio)
    }
    this.composer.setSize(width, height)
    this.sizeBlurTargets(width, height)
  }

  setAoEnabled(enabled: boolean): void {
    this.aoEnabled = enabled
  }

  /** 0.6.0: how strongly the occlusion darkens (0 none … 1 full). */
  setAoIntensity(intensity: number): void {
    this.aoPass.blendIntensity = intensity
  }

  /** Wireframe view: the AO pass draws solid surfaces regardless, so it is skipped. */
  setAoSuppressed(suppressed: boolean): void {
    this.aoSuppressed = suppressed
  }

  setBloomEnabled(enabled: boolean): void {
    this.bloomPass.enabled = enabled
  }

  /**
   * 0.6.0: the glow's strength. It scales the pass's own mip composite, which
   * both output paths read, so it holds over a colour and over an environment.
   */
  setBloomStrength(strength: number): void {
    this.bloomPass.strength = strength
  }

  /** 0.6.0: Gaussian-blur a texture background (no effect on a solid colour). */
  setBackgroundBlur(enabled: boolean): void {
    this.backgroundBlur = enabled
  }

  /** Keep the bloom threshold above lit white as the lighting Intensity changes. */
  setLightingIntensity(intensity: number): void {
    const threshold = BLOOM_THRESHOLD_PER_INTENSITY * Math.max(intensity, BLOOM_MIN_INTENSITY)
    this.bloomPass.threshold = threshold
    this.bloomHighPass.smoothWidth.value = threshold * BLOOM_KNEE
    this.bloomHighPass.maxLuminance.value = threshold * BLOOM_INPUT_CAP
  }

  /** Scale AO to the scene. `null` (empty scene) leaves the last values. */
  setSceneRadius(sceneRadius: number | null): void {
    if (sceneRadius === null || !Number.isFinite(sceneRadius) || sceneRadius <= 0) return
    const radius = sceneRadius * AO_RADIUS_FRACTION
    this.aoPass.updateGtaoMaterial({ radius, thickness: radius * AO_THICKNESS_PER_RADIUS })
    this.aoPass.updatePdMaterial({ depthPhi: radius * AO_DENOISE_DEPTH_PER_RADIUS })
  }

  dispose(): void {
    this.aoPass.dispose()
    this.bloomPass.dispose()
    this.stockOutput.dispose()
    this.compositeOutput.dispose()
    for (const target of this.bgTargets) target.dispose()
    this.blurMaterial.dispose()
    this.blurQuad.dispose()
    this.composer.dispose()
  }
}
