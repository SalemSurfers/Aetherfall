// Wind: a vertex-shader bend for anything that should move in the breeze.
//
// There is no shader compiler to fight here — the material keeps all of
// Three's lighting and shadows and only replaces <begin_vertex>, adding a
// height-weighted sway driven by a shared time uniform. One material serves
// every tree of a kind, so the whole forest sways for the cost of a uniform.

import * as THREE from 'three';

const uniforms = {
  uTime: { value: 0 },
  uStrength: { value: 1 }
};

/// Advances the wind clock. Call once per frame from the scene.
export function updateWind(elapsed, strength = 1) {
  uniforms.uTime.value = elapsed;
  uniforms.uStrength.value = strength;
}

/// A standard material whose vertices lean in the wind.
///
/// `height` is the model-space height over which the bend reaches full swing,
/// so a 14-unit pine and a 1-unit grass tuft can share the same maths.
export function windMaterial({
  height = 14, amplitude = 0.55, speed = 1.0, color = 0xffffff,
  roughness = 0.86, metalness = 0.02, side = THREE.FrontSide, map = null,
  normalMap = null, roughnessMap = null, normalScale = 0.6, vertexColors = true
} = {}) {
  const material = new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness,
    side,
    map,
    normalMap,
    roughnessMap,
    vertexColors
  });
  material.envMapIntensity = 0.35;
  if (normalMap) material.normalScale = new THREE.Vector2(normalScale, normalScale);

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uStrength = uniforms.uStrength;
    shader.uniforms.uHeight = { value: height };
    shader.uniforms.uAmplitude = { value: amplitude };
    shader.uniforms.uSpeed = { value: speed };

    shader.vertexShader = `
      uniform float uTime;
      uniform float uStrength;
      uniform float uHeight;
      uniform float uAmplitude;
      uniform float uSpeed;
    ` + shader.vertexShader;

    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `
      #include <begin_vertex>
      vec3 windRoot = vec3(0.0);
      #ifdef USE_INSTANCING
        windRoot = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
      #endif
      float windPhase = windRoot.x * 0.11 + windRoot.z * 0.13;
      float bend = clamp(transformed.y / uHeight, 0.0, 1.0);
      bend = bend * bend * (3.0 - 2.0 * bend);
      float gust = 0.72 + 0.28 * sin(uTime * 0.31 + windPhase * 0.4);
      float swayA = sin(uTime * 1.05 * uSpeed + windPhase);
      float swayB = sin(uTime * 2.42 * uSpeed + windPhase * 1.7);
      transformed.x += (swayA * 0.62 + swayB * 0.22) * bend * uAmplitude * uStrength * gust;
      transformed.z += (cos(uTime * 0.83 * uSpeed + windPhase) * 0.42) * bend * uAmplitude * uStrength * gust;
      `
    );
  };

  // Distinct cache key, or Three would hand this program to a plain material.
  material.customProgramCacheKey = () => `wind-${height}-${amplitude}-${speed}`;
  material.userData.persistent = true;
  return material;
}
