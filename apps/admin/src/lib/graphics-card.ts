/** D-219: the graphics card the browser gives the pose estimator, written down with the start of a run: it decides how fast a video is read. '' when the browser does not tell. */
export function graphicsCard(): string {
  try {
    const context = document.createElement('canvas').getContext('webgl2', { powerPreference: 'high-performance' });
    const told = context?.getExtension('WEBGL_debug_renderer_info');
    const name = context && told ? String(context.getParameter(told.UNMASKED_RENDERER_WEBGL)) : '';
    context?.getExtension('WEBGL_lose_context')?.loseContext();
    return name.slice(0, 200);
  } catch {
    return '';
  }
}
