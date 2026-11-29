/* Draw the homepage's sourced PCB and independently placed component meshes in WebGL. */
"use strict";

const shadowResolution = 1024;
const vertexSource = `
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

const fragmentSource = `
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

/** Turns around the board's normal, then tips the result toward the viewer. */
function pcbRotation(tilt, spin, yaw = 0) {
  const a = Math.cos(tilt), b = Math.sin(tilt);
  const c = Math.cos(spin), d = Math.sin(spin);
  const e = Math.cos(yaw), f = Math.sin(yaw);
  return [
    e*c+f*b*d, a*d, -f*c+e*b*d,
    -e*d+f*b*c, a*c, f*d+e*b*c,
    f*a, -b, e*a,
  ];
}

/**
 * Bake the board artwork and a separate map of the routed copper.
 * @param {object} data The Eagle export with board size, traces, vias and pads.
 * @returns {{surface: HTMLCanvasElement, copper: HTMLCanvasElement}}
 */
function pcbBoardArt(data) {
  const image = document.createElement("canvas");
  image.width = 1024;
  image.height = 512;
  const ctx = image.getContext("2d");
  const copper = document.createElement("canvas");
  copper.width = image.width;
  copper.height = image.height;
  const paths = copper.getContext("2d");
  const [width, height] = data.size;
  ctx.setTransform(image.width / width, 0, 0, -image.height / height, 0, image.height);
  paths.setTransform(copper.width / width, 0, 0, -copper.height / height, 0, copper.height);
  paths.fillStyle = "#000";
  paths.fillRect(0, 0, width, height);
  paths.globalCompositeOperation = "lighter";
  const mask = ctx.createLinearGradient(4, 0, width, height);
  mask.addColorStop(0, "#102f36");
  mask.addColorStop(.44, "#143a3c");
  mask.addColorStop(1, "#22564b");
  ctx.fillStyle = mask;
  ctx.fillRect(0, 0, width, height);
  ctx.lineCap = paths.lineCap = "round";
  for (const [x1, y1, x2, y2, lineWidth, layer] of data.routes) {
    const trace = new Path2D();
    trace.moveTo(x1, y1);
    trace.lineTo(x2, y2);
    ctx.strokeStyle = layer === 1 ? "#528971" : "#1a3a3b";
    ctx.lineWidth = lineWidth;
    ctx.stroke(trace);
    // Red and green keep the two layers independent even where tracks cross.
    paths.strokeStyle = "#000030";
    paths.lineWidth = lineWidth + .36;
    paths.stroke(trace);
    paths.strokeStyle = layer === 1 ? "#ff0000" : "#00ff00";
    paths.lineWidth = lineWidth;
    paths.stroke(trace);
  }
  for (const [x, y, drill] of data.vias) {
    pcbCircle(ctx, x, y, drill / 2 + .12, "#ac8155");
    pcbCircle(ctx, x, y, drill / 2, "#182b2d");
    paths.beginPath();
    paths.arc(x, y, drill / 2 + .06, 0, 2 * Math.PI);
    paths.strokeStyle = "#b96435";
    paths.lineWidth = .12;
    paths.stroke();
  }
  for (const [x, y, w, h, angle, drill] of data.pads) {
    if (drill) {
      pcbCircle(ctx, x, y, Math.max(drill / 2 + .27, w / 2), "#cca474");
      pcbCircle(ctx, x, y, drill / 2, "#192724");
      continue;
    }
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle * Math.PI / 180);
    ctx.fillStyle = "#d6ae77";
    ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.restore();
  }
  ctx.font = "600 2.55px sans-serif";
  ctx.fillStyle = "#e0eadf";
  ctx.save();
  ctx.translate(32.4, 4.5);
  ctx.scale(1, -1);
  ctx.fillText("KiCraft", 0, 0);
  ctx.restore();
  ctx.font = "600 .69px monospace";
  for (const [reference, , x, y] of data.parts) {
    ctx.save();
    ctx.translate(x + .4, y - .9);
    ctx.scale(1, -1);
    ctx.fillText(reference, 0, 0);
    ctx.restore();
  }
  for (const [x, y, drill] of data.holes) {
    pcbCircle(ctx, x, y, drill / 2 + .32, "#c0aa7e");
    ctx.globalCompositeOperation = "destination-out";
    pcbCircle(ctx, x, y, drill / 2, "#000");
    ctx.globalCompositeOperation = "source-over";
  }
  return { surface: image, copper };
}

/** Draw a filled drill or via circle in board coordinates. */
function pcbCircle(ctx, x, y, radius, color) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, 2 * Math.PI);
  ctx.fillStyle = color;
  ctx.fill();
}

/** Build the rounded board outline with top, bottom, and edge faces. */
function pcbOutline([width, height], holes) {
  const radius = 2.54;
  const edge = [];
  for (let corner = 0; corner < 4; corner++) {
    const quadrant = corner * Math.PI / 2;
    const cx = (width / 2 - radius) * (corner === 0 || corner === 3 ? 1 : -1);
    const cy = (height / 2 - radius) * (corner < 2 ? 1 : -1);
    for (let point = 0; point <= 8; point++) {
      const angle = quadrant + point * Math.PI / 16;
      edge.push([cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)]);
    }
  }
  const mesh = [];
  const vertex = (point, z, normal, color) => mesh.push(...point.map(v => v * 1000), z * 1000, ...normal, ...color);
  const surface = [.10, .20, .20], rim = [.32, .27, .18];
  for (let index = 0; index < edge.length; index++) {
    const a = edge[index], b = edge[(index + 1) % edge.length];
    for (const point of [[0, 0], a, b]) vertex(point, 0, [0, 0, 1], surface);
    for (const point of [[0, 0], b, a]) vertex(point, -1.5, [0, 0, -1], surface);
    const dx = b[0] - a[0], dy = b[1] - a[1], length = Math.hypot(dx, dy);
    const normal = [dy / length, -dx / length, 0];
    for (const [point, z] of [[a, 0], [b, -1.5], [b, 0], [a, 0], [a, -1.5], [b, -1.5]]) {
      vertex(point, z, normal, rim);
    }
  }
  for (const [x, y, diameter] of holes) {
    const radius = diameter / 2;
    for (let segment = 0; segment < 24; segment++) {
      const a1 = segment * Math.PI / 12, a2 = (segment + 1) * Math.PI / 12;
      const cn = Math.cos((a1 + a2) / 2), sn = Math.sin((a1 + a2) / 2);
      const a = [x-width/2+radius*Math.cos(a1), y-height/2+radius*Math.sin(a1)];
      const b = [x-width/2+radius*Math.cos(a2), y-height/2+radius*Math.sin(a2)];
      for (const [point, z] of [[a, 0], [b, -1.5], [b, 0], [a, 0], [a, -1.5], [b, -1.5]]) {
        vertex(point, z, [-cn, -sn, 0], [.22, .22, .13]);
      }
    }
  }
  return new Float32Array(mesh);
}

/** Upload one static mesh and its position, normal and color attributes. */
function pcbUpload(gl, attributes, vertices, packed = false) {
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
  const stride = packed ? 12 : 36;
  return {
    count: vertices.byteLength / stride,
    dispose() { gl.deleteBuffer(buffer); },
    bind() {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.vertexAttribPointer(attributes.position, 3, packed ? gl.SHORT : gl.FLOAT, false, stride, 0);
      gl.vertexAttribPointer(attributes.normal, 3, packed ? gl.BYTE : gl.FLOAT, packed, stride, packed ? 6 : 12);
      gl.vertexAttribPointer(attributes.color, 3, packed ? gl.UNSIGNED_BYTE : gl.FLOAT, packed, stride, packed ? 9 : 24);
    },
  };
}

/** Link the vertex and lighting code for this scene. */
function pcbProgram(gl) {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  return program;
}

/** Give each mounted part its own start time, direction and lift. */
function pcbPartMotion(reference, x, y, index, delay) {
  if (reference === "X6") return [0, -7.1, 6.3, 16, .69];
  if (reference === "IC1") return [.20, 3, 13.4, 18];
  if (reference === "JP1") return [.38, -1, -10, 8];
  if (reference === "JP3") return [.45, 4, 10, 5];
  if (reference === "X1") return [delay, -3, 7.5, 12];
  if (reference === "U1") return [delay, 7, 3, 11];
  return [delay, x * .19, y * .28 + (index % 2 ? 3 : -2), 4 + (index % 7) * 1.05];
}

/**
 * Allocate the texture and depth buffer used to record which objects block the key light.
 * @param {WebGLRenderingContext} gl
 * @returns {{framebuffer: WebGLFramebuffer, texture: WebGLTexture, depth: WebGLRenderbuffer}}
 */
function pcbShadowTarget(gl) {
  const texture = gl.createTexture();
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, shadowResolution, shadowResolution, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  const framebuffer = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  const depth = gl.createRenderbuffer();
  gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
  gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, shadowResolution, shadowResolution);
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
    throw new Error("The PCB shadow buffer is unavailable.");
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.bindTexture(gl.TEXTURE_2D, null);
  gl.activeTexture(gl.TEXTURE0);
  return { framebuffer, texture, depth };
}

/**
 * Create the scene once and return a painter for normalized scroll poses.
 * @param {HTMLCanvasElement} canvas
 * @param {object} data The board dimensions, copper art, and component meshes.
 * @param {string[]} labeledReferences Component references that need screen positions.
 */
export function createPcbScene(canvas, data, labeledReferences = []) {
  const gl = canvas.getContext("webgl", { alpha: true, antialias: true });
  if (!gl) return null;
  const program = pcbProgram(gl);
  const attributes = Object.fromEntries(["position", "normal", "color"].map(name => {
    const location = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(location);
    return [name, location];
  }));
  const uniforms = Object.fromEntries(
    ["camera", "rotation", "offset", "size", "zoom", "centerX", "fit", "boardArt", "boardSize", "drawBoard", "copperArt", "copperPulse",
      "shadowPass", "lightView", "castDepth", "keyDirection", "partHighlight"]
      .map(name => [name, gl.getUniformLocation(program, name)]),
  );
  const board = pcbUpload(gl, attributes, pcbOutline(data.size, data.holes));
  const meshes = Object.fromEntries(Object.entries(data.meshes).map(([name, bytes]) => [
    name, pcbUpload(gl, attributes, Uint8Array.from(atob(bytes), letter => letter.charCodeAt(0)), true),
  ]));
  const [boardWidth, boardHeight] = data.size;
  const trace = data.neopixelTrace.map(([x, y]) => [x - boardWidth / 2, y - boardHeight / 2]);
  const labels = new Set(labeledReferences);
  const usb = data.parts.find(([reference]) => reference === "X6");
  const originX = usb?.[2] ?? boardWidth / 2, originY = usb?.[3] ?? boardHeight / 2;
  const diagonal = Math.hypot(boardWidth, boardHeight);
  const parts = data.parts.map(([reference, kind, x, y, angle, size], index) => {
    const cx = x - boardWidth / 2, cy = y - boardHeight / 2;
    const delay = .26 + .24 * Math.hypot(x - originX, y - originY) / diagonal;
    return { reference, mesh: meshes[kind], cx, cy, angle: angle * Math.PI / 180, size, motion: pcbPartMotion(reference, cx, cy, index, delay) };
  });
  const shadow = pcbShadowTarget(gl);
  const lightView = pcbRotation(-.43, 0, .52);
  const light = [lightView[2], lightView[5], lightView[8]];
  const { surface, copper } = pcbBoardArt(data);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  const artTextures = [];
  for (const [unit, art] of [[gl.TEXTURE0, surface], [gl.TEXTURE2, copper]]) {
    const texture = gl.createTexture();
    artTextures.push(texture);
    gl.activeTexture(unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, art);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
  }
  gl.activeTexture(gl.TEXTURE0);
  gl.uniform1i(uniforms.boardArt, 0);
  gl.uniform1i(uniforms.castDepth, 1);
  gl.uniform1i(uniforms.copperArt, 2);
  gl.uniform2f(uniforms.boardSize, boardWidth, boardHeight);
  gl.uniformMatrix3fv(uniforms.lightView, false, lightView);
  gl.disable(gl.DITHER);
  gl.enable(gl.DEPTH_TEST);
  let previousSeparation = -1;
  let poses = [];
  const boardRotation = pcbRotation(0, 0);

  /** Draw the assembly for either render pass, with an optional highlighted component. */
  function drawGeometry(separation, highlights = {}) {
    gl.uniform1i(uniforms.drawBoard, 1);
    gl.uniform1f(uniforms.partHighlight, 0);
    gl.uniformMatrix3fv(uniforms.rotation, false, boardRotation);
    gl.uniform3f(uniforms.offset, 0, -4 * separation, 0);
    gl.uniform1f(uniforms.size, 1);
    board.bind();
    gl.drawArrays(gl.TRIANGLES, 0, board.count);

    gl.uniform1i(uniforms.drawBoard, 0);
    for (const pose of poses) {
      gl.uniform1f(uniforms.partHighlight, highlights[pose.reference] ?? 0);
      gl.uniformMatrix3fv(uniforms.rotation, false, pose.rotation);
      gl.uniform3fv(uniforms.offset, pose.offset);
      gl.uniform1f(uniforms.size, pose.size);
      pose.mesh.bind();
      gl.drawArrays(gl.TRIANGLES, 0, pose.mesh.count);
    }
  }

  /**
   * Paint the board at one scroll pose.
   * @param {{ tilt: number, spin: number, yaw: number, pan: number }} view Camera angles in radians and horizontal offset.
   * @param {number} separation
   * @param {[number, number] | null} pointer
   * @param {Record<string, number>} highlights Highlight intensity by component reference.
   * @param {{ progress: number, width: number, height: number } | null} layout Full-stage framing and buffer size.
   * @param {boolean} showTrace Whether the scene needs the copper route coordinates.
   * @param {{origin: [number, number], progress: number, opacity: number}|null} pulse The active copper sweep.
   * @returns {{labels: Record<string, [number, number]>, trace: [number, number][], boardPoint: (point: [number, number]) => [number, number]}|undefined}
   */
  function paintPcb(view, separation, pointer, highlights, layout, showTrace, pulse = null) {
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return;
    // Keep one buffer throughout the opening so the browser can resize only the displayed canvas.
    const bufferWidth = layout?.width ?? width;
    const bufferHeight = layout?.height ?? height;
    const ratio = Math.min(1.5, window.devicePixelRatio || 1, 1920 / bufferWidth, 1280 / bufferHeight);
    const w = Math.round(bufferWidth * ratio), h = Math.round(bufferHeight * ratio);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    // Camera motion leaves the shadow map valid until the components move.
    if (separation !== previousSeparation) {
      previousSeparation = separation;
      poses = parts.map((part) => {
        const [delay, dx, dy, dz, yaw = 0] = part.motion;
        const amount = Math.max(0, (separation - delay) / (1 - delay));
        const lift = amount * amount * (3 - 2 * amount);
        return {
          reference: part.reference,
          mesh: part.mesh,
          size: part.size,
          rotation: pcbRotation(-.07 * lift, part.angle + .13 * lift, yaw * lift),
          offset: [part.cx + dx * lift, part.cy - 4 * separation + dy * lift, dz * lift],
        };
      });

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, shadow.framebuffer);
      gl.viewport(0, 0, shadowResolution, shadowResolution);
      gl.clearColor(1, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniform1i(uniforms.shadowPass, 1);
      drawGeometry(separation);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.bindTexture(gl.TEXTURE_2D, shadow.texture);
      gl.activeTexture(gl.TEXTURE0);
    }

    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const composition = layout?.progress ?? 0;
    const boardArea = 1 - .36 * composition;
    const centerX = view.pan * .31 * composition;
    const aspect = width * boardArea / height;
    const fitX = Math.min(1, 1 / aspect) * boardArea, fitY = Math.min(1, aspect);
    const compactZoom = 3.95 - 1.1 * separation;
    const closer = composition * (.46 - .2 * separation);
    const zoom = (compactZoom + closer) * Math.min(1, Math.max(1, aspect) / 1.22);
    gl.uniform2f(uniforms.fit, fitX, fitY);
    gl.uniform1f(uniforms.zoom, zoom);
    gl.uniform1f(uniforms.centerX, centerX);
    const [inspectX, inspectY] = pointer ?? [.5, .5];
    const camera = pcbRotation(view.tilt + (inspectY - .5) * .12, view.spin,
      view.yaw + (inspectX - .5) * .24);
    gl.uniformMatrix3fv(uniforms.camera, false, camera);
    gl.uniform3f(uniforms.keyDirection,
      camera[0] * light[0] + camera[3] * light[1] + camera[6] * light[2],
      camera[1] * light[0] + camera[4] * light[1] + camera[7] * light[2],
      camera[2] * light[0] + camera[5] * light[1] + camera[8] * light[2],
    );
    if (pulse) {
      const [x, y] = pulse.origin;
      const reach = Math.hypot(boardWidth / 2 + Math.abs(x), boardHeight / 2 + Math.abs(y)) + 5;
      gl.uniform4f(uniforms.copperPulse, x, y, reach * pulse.progress, pulse.opacity);
    } else {
      gl.uniform4f(uniforms.copperPulse, 0, 0, 0, 0);
    }
    gl.uniform1i(uniforms.shadowPass, 0);
    drawGeometry(separation, highlights);

    // The route and labels use the same projection as the GPU.
    const project = (x, y, z) => {
      const viewX = camera[0] * x + camera[3] * y + camera[6] * z;
      const viewY = camera[1] * x + camera[4] * y + camera[7] * z;
      const distance = 112 - (camera[2] * x + camera[5] * y + camera[8] * z);
      return [
        (1 + centerX + viewX * zoom * fitX / distance) * 50,
        (1 - viewY * zoom * fitY / distance) * 50,
      ];
    };
    const positions = {};
    for (const pose of poses) {
      if (labels.has(pose.reference)) {
        positions[pose.reference] = project(...pose.offset);
      }
    }
    return {
      labels: positions,
      trace: showTrace ? trace.map(([x, y]) => project(x, y - 4 * separation, 0)) : [],
      // Reverse the camera projection onto the board's top plane.
      boardPoint([u, v]) {
        const rayX = (2 * u - 1 - centerX) / (zoom * fitX);
        const rayY = (1 - 2 * v) / (zoom * fitY);
        const distance = 112 * camera[8] / (camera[8] - camera[6] * rayX - camera[7] * rayY);
        const viewX = rayX * distance, viewY = rayY * distance, viewZ = 112 - distance;
        const x = camera[0] * viewX + camera[1] * viewY + camera[2] * viewZ;
        const y = camera[3] * viewX + camera[4] * viewY + camera[5] * viewZ + 4 * separation;
        return [
          Math.max(-boardWidth / 2, Math.min(boardWidth / 2, x)),
          Math.max(-boardHeight / 2, Math.min(boardHeight / 2, y)),
        ];
      },
    };
  }

  return {
    paint: paintPcb,
    dispose() {
      board.dispose();
      for (const mesh of Object.values(meshes)) mesh.dispose();
      for (const texture of artTextures) gl.deleteTexture(texture);
      gl.deleteFramebuffer(shadow.framebuffer);
      gl.deleteTexture(shadow.texture);
      gl.deleteRenderbuffer(shadow.depth);
      gl.useProgram(null);
      gl.deleteProgram(program);
    },
  };
}
