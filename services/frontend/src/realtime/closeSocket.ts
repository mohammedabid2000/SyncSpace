const CONNECTING = 0;

/**
 * Close a WebSocket without browser console noise. Its handlers are removed
 * first, so nothing reacts to this close (no reconnect, no status change).
 *
 * Still connecting: Chrome logs "WebSocket is closed before the connection is
 * established" when close() is called now, so the socket closes as soon as it
 * opens instead. `immediately` (the page is being unloaded) closes it now,
 * since there is no later.
 */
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

/**
 * Run `onLeave` when the page is unloaded (reload, another site), so the app
 * closes its sockets itself: Firefox reports a socket cut off by the unload as
 * an error ("was interrupted while the page was loading"). A page kept in the
 * back/forward cache is left alone. Returns the function removing the listener.
 */
export function onPageLeave(onLeave: () => void): () => void {
  const listener = (event: PageTransitionEvent) => {
    if (!event.persisted) onLeave();
  };
  window.addEventListener("pagehide", listener);
  return () => window.removeEventListener("pagehide", listener);
}
