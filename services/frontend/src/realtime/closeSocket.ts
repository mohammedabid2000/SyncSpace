const CONNECTING = 0;

export function closeSocket(socket: WebSocket, immediately = false) {
  socket.onmessage = null;
  socket.onclose = null;
  socket.onerror = null;
  if (socket.readyState === CONNECTING && !immediately) {
    socket.onopen = () => socket.close();
    return;
  }
  socket.onopen = null;
  socket.close();
}

export function onPageLeave(onLeave: () => void): () => void {
  const listener = (event: PageTransitionEvent) => {
    if (!event.persisted) onLeave();
  };
  window.addEventListener("pagehide", listener);
  return () => window.removeEventListener("pagehide", listener);
}
