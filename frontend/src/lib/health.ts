export async function checkHealth() {
  const response = await fetch('/api/health', {
    signal: AbortSignal.timeout(5000),
  });
  return response.ok && (await response.json()).status === 'ok';
}
