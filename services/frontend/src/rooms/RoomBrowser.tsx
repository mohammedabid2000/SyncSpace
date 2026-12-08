import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError as NekoApiError, mount, NekoClient, selectControlling, WebRTCTransport } from "@m1k1o/neko";
import Button from "../components/Button";
import { errorMessage } from "../api/client";
import { getNekoConnection } from "../data/rooms";

const STREAM_TIMEOUT_MS = 15_000;
const BROWSER_STARTUP_TIMEOUT_MS = 90_000;

interface BrowserSession {
  client: NekoClient;
  canHost: boolean;
}

interface RoomBrowserProps {
  roomId: string;
  displayName: string;
}

async function connectBrowser(roomId: string, name: string, signal: AbortSignal): Promise<BrowserSession> {
  if (!WebRTCTransport.supported()) throw new Error("WebRTC is unavailable");

  const connection = await getNekoConnection(roomId, signal);
  if (!/^\/neko\/\d{1,10}\/$/.test(connection.path)) throw new Error("Invalid browser path");

  const client = new NekoClient({ autoplay: true });
  client.setUrl(new URL(connection.path, window.location.origin).href);

  // The room can be ready before its Firefox container starts accepting HTTP.
  const startupDeadline = performance.now() + BROWSER_STARTUP_TIMEOUT_MS;
  for (;;) {
    signal.throwIfAborted();
    try {
      await client.login(name, connection.password);
      signal.throwIfAborted();
      return { client, canHost: connection.role === "owner" };
    } catch (error) {
      if (!(error instanceof NekoApiError) || ![502, 503, 504].includes(error.status) || performance.now() >= startupDeadline) throw error;
      await new Promise((resolve) => window.setTimeout(resolve, 1000));
    }
  }
}

export default function RoomBrowser({ roomId, displayName }: RoomBrowserProps) {
  const [session, setSession] = useState<BrowserSession | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    // Wait until this mount survives the development Strict Mode effect replay.
    queueMicrotask(() => {
      if (signal.aborted) return;
      connectBrowser(roomId, displayName, signal)
        .then((connected) => {
          if (!signal.aborted) setSession(connected);
        })
        .catch((error) => {
          if (!signal.aborted) {
            setError(errorMessage(error, "Could not open the virtual browser. Try again."));
          }
        });
    });
    return () => controller.abort();
  }, [roomId, displayName, attempt]);

  const connectionFailed = useCallback((message: string) => {
    setSession(null);
    setError(message);
  }, []);

  function retry() {
    setError("");
    setAttempt((previous) => previous + 1);
  }

  if (session) return <BrowserStream session={session} onFailure={connectionFailed} />;

  return (
    <div className="relative flex aspect-video w-full min-w-0 items-center justify-center overflow-hidden rounded-2xl rounded-tl-none bg-secondary bg-[radial-gradient(ellipse_at_50%_45%,#17364D_0%,#0D2434_65%)] text-white">
      {error ? (
        <div className="flex max-w-xl flex-col items-center px-6 text-center">
          <p role="alert" className="text-sm">{error}</p>
          <Button variant="primary" size="lg" onClick={retry} className="mt-4">Try again</Button>
        </div>
      ) : (
        <p role="status" className="text-sm">Connecting to the virtual browser…</p>
      )}
    </div>
  );
}

function BrowserStream({ session: { client, canHost }, onFailure }: { session: BrowserSession; onFailure: (message: string) => void }) {
  const surface = useRef<HTMLDivElement>(null);
  const [connected, setConnected] = useState(false);
  const [controlling, setControlling] = useState(false);
  const [soundBlocked, setSoundBlocked] = useState(false);

  useEffect(() => {
    const element = surface.current;
    if (!element) return;
    const detach = mount(client, element);
    let deadline: number | undefined;
    const waitForVideo = () => {
      window.clearTimeout(deadline);
      deadline = window.setTimeout(() => {
        onFailure("The virtual browser could not establish a video connection.");
      }, STREAM_TIMEOUT_MS);
    };
    waitForVideo();

    const offStatus = client.events.on("connection.status", (status) => {
      if (status === "connected" && canHost && !client.state.control.host_id) client.request();
    });
    const offPlaying = client.store.subscribe((state) => state.video.playing, (playing) => {
      setConnected(playing);
      if (playing) window.clearTimeout(deadline);
      else waitForVideo();
    });
    const offClose = client.events.on("connection.closed", () => {
      onFailure("The virtual browser disconnected.");
    });
    const offControl = client.store.subscribe(selectControlling, setControlling);
    const offSound = client.store.subscribe((state) => state.video.mutedByAutoplay, setSoundBlocked);

    let active = true;
    queueMicrotask(() => { if (active) client.connect(); });

    return () => {
      active = false;
      window.clearTimeout(deadline);
      offStatus();
      offPlaying();
      offClose();
      offControl();
      offSound();
      detach();
      client.disconnect();
    };
  }, [client, canHost, onFailure]);

  return (
    <div className="relative aspect-video w-full overflow-hidden rounded-2xl rounded-tl-none bg-secondary">
      <div ref={surface} className="absolute inset-0" aria-label="Virtual browser stream" />
      {!connected && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-white" role="status">
          Connecting to the virtual browser…
        </div>
      )}
      {connected && ((canHost && !controlling) || soundBlocked) && (
        <div className="absolute bottom-3 end-3 flex gap-2">
          {canHost && !controlling && <Button variant="light" size="sm" onClick={() => client.request()}>Take control</Button>}
          {soundBlocked && <Button variant="light" size="sm" onClick={() => client.unmute()}>Enable sound</Button>}
        </div>
      )}
    </div>
  );
}
