/**
 * The board's GLSL shaders, kept apart from the JavaScript that drives them.
 *
 * The vertex shader places each mesh (the board or a part) in the scene and projects it for
 * either the camera or the key light. The fragment shader paints the board's artwork onto its
 * faces, lights everything with a key, fill and rim light plus shadows from the key, and adds
 * the copper pulse and the part highlight.
 */

/** Width and height in pixels of the depth map the key light's shadows are read from. */
export const shadowResolution = 1024;
/** Places a vertex for the camera pass, or for the key light's shadow pass when ``shadowPass`` is set. */
export const vertexSource = `
  attribute vec3 position;
  attribute vec3 normal;
  attribute vec3 color;
  uniform mat3 camera, rotation, lightView;
  uniform vec3 offset;
  uniform float size, zoom, centerX;
  uniform vec2 fit;
  uniform bool shadowPass;
  varying vec3 colorIn, normalIn, local, viewPosition, shadowPosition;

  void main() {
    local = position / 1000.0;
    vec3 world = rotation * local * size + offset;
    vec3 lightPosition = lightView * world;
    vec3 shadowClip = vec3(lightPosition.x / 52.0, lightPosition.y / 43.0, -lightPosition.z / 70.0);
    shadowPosition = shadowClip * .5 + .5;
    viewPosition = camera * world;
    float distance = 112.0 - viewPosition.z;
    vec2 projected = viewPosition.xy * zoom * fit + vec2(centerX * distance, 0.0);
    gl_Position = shadowPass ? vec4(shadowClip, 1.0) : vec4(projected, distance - 10.0, distance);
    normalIn = camera * rotation * normal;
    colorIn = color;
  }`;

/** Paints the board art, lights and shadows each surface, and adds the copper pulse and highlights. */
export const fragmentSource = `
  #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
  #else
    precision mediump float;
  #endif
  uniform sampler2D boardArt, castDepth, copperArt;
  uniform vec2 boardSize;
  uniform vec4 copperPulse;
  uniform vec3 keyDirection;
  uniform bool drawBoard, shadowPass;
  uniform float partHighlight;
  varying vec3 colorIn, normalIn, local, viewPosition, shadowPosition;

  float shadowTap(vec2 offset, float depth) {
    vec2 stored = texture2D(castDepth, shadowPosition.xy + offset / ${shadowResolution}.0).rg;
    return step(depth, stored.x + stored.y / 255.0);
  }

  float keyVisibility(float facing) {
    if (any(lessThan(shadowPosition, vec3(0.0))) || any(greaterThan(shadowPosition, vec3(1.0)))) return 1.0;
    float depth = shadowPosition.z - mix(.0032, .0018, max(facing, 0.0));
    return (shadowTap(vec2(0.0), depth) + shadowTap(vec2(1.8, 1.4), depth) +
      shadowTap(vec2(-1.8, 1.4), depth) + shadowTap(vec2(1.8, -1.4), depth) +
      shadowTap(vec2(-1.8, -1.4), depth)) * .2;
  }

  void main() {
    vec3 base = colorIn;
    bool boardTop = drawBoard && local.z > -.01;
    bool boardFace = boardTop || (drawBoard && local.z < -1.49);
    if (boardFace) {
      vec4 ink = texture2D(boardArt, local.xy / boardSize + .5);
      if (ink.a < .5) discard;
      if (boardTop) base = ink.rgb;
    }
    if (shadowPass) {
      float depth = gl_FragCoord.z * 255.0;
      gl_FragColor = vec4(floor(depth) / 255.0, fract(depth), 0.0, 1.0);
      return;
    }

    // Separate the gold, plated metal and solder mask responses.
    float metal = drawBoard ? (boardTop ? smoothstep(.06, .15, base.r - base.g) : .08)
      : smoothstep(.44, .55, base.r) * (1.0 - smoothstep(.86, .89, base.r))
        * smoothstep(.44, .53, base.g);
    // Fine variation is stronger in the solder mask and molded packages than on metal.
    float textureGrain = fract(sin(dot(floor(local.xy * 28.0), vec2(.191, .374))) * 173.473) - .5;
    base *= 1.0 + textureGrain * mix(.075, .018, metal);
    // Darken the laminate and solder mask while retaining the plated pads and printed markings.
    float pigment = drawBoard ? (1.0 - metal) * (1.0 - smoothstep(.32, .68, max(base.r, max(base.g, base.b)))) : 0.0;
    base *= mix(vec3(1.0), vec3(.64, .71, .67), pigment);
    float roughness = mix(drawBoard ? .79 : .76, .26, metal);
    vec3 normal = normalize(normalIn);
    vec3 eye = normalize(vec3(0.0, 0.0, 112.0) - viewPosition);
    vec3 reflection = reflect(-eye, normal);
    float facing = max(dot(normal, keyDirection), 0.0);
    float visibility = keyVisibility(facing);
    vec3 rimDirection = normalize(vec3(.57, .46, -.34));
    vec3 fillDirection = normalize(vec3(.39, -.55, .6));
    float rim = max(dot(normal, rimDirection), 0.0);
    float fill = max(dot(normal, fillDirection), 0.0);
    float fresnel = pow(clamp(1.0 - dot(eye, normal), 0.0, 1.0), 3.0);

    // These broad reflection lobes represent studio light panels.
    float keySpec = pow(max(dot(reflection, keyDirection), 0.0), mix(56.0, 11.0, roughness));
    float blueSpec = pow(max(dot(reflection, fillDirection), 0.0), mix(19.0, 5.0, roughness));
    float strip = 1.0 - smoothstep(.09, .48, abs(reflection.x + reflection.y * .52 + .15));
    float brush = sin(local.x * 31.0 + local.y * 16.0) * .016 * metal;
    vec3 keyColor = vec3(1.0, .88, .74);
    vec3 blue = vec3(.46, .64, 1.0);
    vec3 teal = vec3(.32, .77, .60);

    vec3 diffuse = base * (.29 + facing * visibility * .59 * keyColor + .21 * fill * blue + .23 * rim * teal);
    vec3 reflected = mix(vec3(.078), base * .67 + .13, metal);
    vec3 sheen = reflected * (keySpec * keyColor * .73 * visibility + blueSpec * blue * .75 +
      strip * (.09 + metal * .22 + brush) * vec3(.63, .79, 1.0));
    vec3 edge = fresnel * (rim * teal + fill * blue) * (.12 + metal * .24);
    vec3 shaded = diffuse + sheen + edge;
    if (boardFace && copperPulse.w > 0.0) {
      vec3 copper = texture2D(copperArt, local.xy / boardSize + .5).rgb;
      vec2 layers = boardTop ? copper.rg : copper.gr;
      float passed = copperPulse.z - distance(local.xy, copperPulse.xy);
      float wake = smoothstep(-1.6, 3.4, passed);
      float front = (1.0 - smoothstep(.0, 5.0, abs(passed - 1.0))) * wake;
      vec3 glow = layers.x * vec3(1.0, .56, .28) + layers.y * vec3(.17, .48, .46);
      glow += copper.b * vec3(.56, .22, .11);
      shaded += glow * copperPulse.w * (.69 * wake + .88 * front);
    }
    shaded += vec3(.93, .74, .40) * partHighlight * (.10 + .17 * fresnel);
    gl_FragColor = vec4(clamp(shaded, 0.0, 1.0), 1.0);
  }`;
