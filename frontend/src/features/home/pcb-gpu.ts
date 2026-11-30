/** WebGL plumbing for the board scene: the shader program, vertex buffers, and the shadow map's buffer. */

import { fragmentSource, shadowResolution, vertexSource } from "./pcb-shaders";

/** Where each vertex attribute lives in the linked program. */
export type Attributes = { position: number; normal: number; color: number };

/** A mesh on the GPU: how many vertices to draw, how to bind them, and how to free them. */
export type GpuMesh = { count: number; bind: () => void; dispose: () => void };

/** Compile both shaders, link them, and make the program current. Throws with the driver's log on failure. */
export function compileProgram(gl: WebGLRenderingContext): WebGLProgram {
  const program = gl.createProgram()!;
  for (const [type, source] of [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]] as [number, string][]) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "Shader failed to compile.");
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "Shader program failed to link.");
  gl.useProgram(program);
  return program;
}

/**
 * Upload one static mesh. Vertices are either unpacked (nine floats: position, normal, colour,
 * as ``boardOutline`` builds) or ``packed`` as the part meshes are: 12 bytes per vertex, with the
 * position as three 16-bit integers, the normal as three signed bytes, and the colour as three
 * unsigned bytes.
 */
export function uploadMesh(gl: WebGLRenderingContext, attributes: Attributes, vertices: BufferSource, packed = false): GpuMesh {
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

/** The off-screen target the shadow pass draws depth into. */
export type ShadowTarget = { framebuffer: WebGLFramebuffer; texture: WebGLTexture; depth: WebGLRenderbuffer };

/**
 * Allocate the texture and depth buffer used to record which objects block the key light.
 * The texture sits on unit 1, where the fragment shader reads it as ``castDepth``.
 */
export function createShadowTarget(gl: WebGLRenderingContext): ShadowTarget {
  const texture = gl.createTexture()!;
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, shadowResolution, shadowResolution, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  const framebuffer = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  const depth = gl.createRenderbuffer()!;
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
