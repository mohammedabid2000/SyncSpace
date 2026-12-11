import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError as NekoApiError, mount, NekoClient, selectControlling, WebRTCTransport } from "@m1k1o/neko";
import Button from "../components/Button";
import { ApiError, errorMessage } from "../api/client";
import { getNekoConnection, getRoom, giveBrowserControl, startRoomBrowser } from "../data/rooms";

const STREAM_TIMEOUT_MS = 15_000;
const BROWSER_STARTUP_TIMEOUT_MS = 90_000;

interface BrowserSession {
  client: NekoClient;
  canHost: boolean;
  managed: boolean;
}

interface RoomBrowserProps {
  roomId: string;
  displayName: string;
  userId?: string;
  isOwner: boolean;
  browserStarted: boolean;
}

async function connectBrowser(roomId: string, name: string, signal: AbortSignal): Promise<BrowserSession> {
  if (!WebRTCTransport.supported()) throw new Error("WebRTC is unavailable");

  const startupDeadline = performance.now() + BROWSER_STARTUP_TIMEOUT_MS;
  for (;;) {
    signal.throwIfAborted();
    try {
      const connection = await getNekoConnection(roomId, signal);
      if (connection.status === "starting") {
        if (performance.now() >= startupDeadline) throw new Error("The browser did not start in time");
        await new Promise((resolve) => window.setTimeout(resolve, 1000));
        continue;
      }
      if (!/^\/neko\/\d{1,10}\/$/.test(connection.path)) throw new Error("Invalid browser path");
      const client = new NekoClient({ autoplay: true });
      client.setUrl(new URL(connection.path, window.location.origin).href);
      if (connection.token) await client.authenticate(connection.token);
      else if (connection.password) await client.login(name, connection.password);
      else throw new Error("Missing browser credentials");
      if (signal.aborted && connection.token) void client.logout().catch(() => {});
      signal.throwIfAborted();
      return { client, canHost: connection.role === "owner", managed: Boolean(connection.token) };
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof ApiError || error instanceof NekoApiError) || ![502, 503, 504].includes(error.status) || performance.now() >= startupDeadline) throw error;
      await new Promise((resolve) => window.setTimeout(resolve, 1000));
    }
  }
}

export default function RoomBrowser({ roomId, displayName, userId, isOwner, browserStarted }: RoomBrowserProps) {
  const [session, setSession] = useState<BrowserSession | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [started, setStarted] = useState(false);
  const [starting, setStarting] = useState(false);
  const ready = browserStarted || started;

  useEffect(() => {
    if (ready) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function checkStatus() {
      const room = await getRoom(roomId, controller.signal).catch(() => null);
      if (controller.signal.aborted) return;
      if (room?.browserStarted) {
        setStarted(true);
        return;
      }
      timer = setTimeout(checkStatus, 5000);
    }
    timer = setTimeout(checkStatus, 5000);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [ready, roomId]);

  async function start() {
    setError("");
    setStarting(true);
    try {
      await startRoomBrowser(roomId);
      setStarted(true);
    } catch (error) {
      setError(errorMessage(error, "Could not start the virtual browser."));
    } finally {
      setStarting(false);
    }
  }

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    const { signal } = controller;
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
  }, [roomId, displayName, attempt, ready]);

  const connectionFailed = useCallback((message: string) => {
    setSession(null);
    setError(message);
  }, []);

  function retry() {
    setError("");
    setAttempt((previous) => previous + 1);
  }

  if (session) return <BrowserStream session={session} roomId={roomId} userId={userId} onFailure={connectionFailed} />;

  return (
    <div className="relative flex aspect-video min-h-min w-full min-w-0 items-center justify-center overflow-hidden rounded-2xl rounded-tl-none bg-secondary bg-[radial-gradient(ellipse_at_50%_45%,#17364D_0%,#0D2434_65%)] text-white">
      {!ready ? (
        <div className="flex max-w-xl flex-col items-center px-6 py-6 text-center">
          <h3 className="text-[32px] font-normal leading-[1.1] tracking-[-0.02em] md:text-[44px]">
            Nothing on screen <span className="accent-word">yet</span>
          </h3>
          <p className="mt-4 max-w-md leading-relaxed text-white/70">
            The host starts the virtual browser for everyone. Then open any site and watch in sync.
          </p>
          {isOwner && (
            <Button variant="primary" size="lg" onClick={start} disabled={starting} className="mt-8">
              {starting ? "Starting…" : "Start the browser"}
            </Button>
          )}
          {error && <p role="alert" className="mt-4 text-sm">{error}</p>}
        </div>
      ) : error ? (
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

function BrowserStream({ session: { client, canHost, managed }, roomId, userId, onFailure }: {
  session: BrowserSession;
  roomId: string;
  userId?: string;
  onFailure: (message: string) => void;
}) {
  const surface = useRef<HTMLDivElement>(null);
  const [connected, setConnected] = useState(false);
  const [controlling, setControlling] = useState(false);
  const [soundBlocked, setSoundBlocked] = useState(false);
  const [controlError, setControlError] = useState("");

  const takeControl = useCallback(async (onlyIfVacant = false) => {
    if (!managed || !userId) {
      client.request();
      return;
    }
    try {
      await giveBrowserControl(roomId, userId, onlyIfVacant);
      setControlError("");
    } catch (error) {
      if (!onlyIfVacant) setControlError(errorMessage(error, "Could not take control."));
    }
  }, [client, managed, roomId, userId]);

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
      if (status === "connected" && canHost && !client.state.control.host_id) void takeControl(true);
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
  }, [client, canHost, onFailure, takeControl]);

  return (
    <div className="relative aspect-video w-full overflow-hidden rounded-2xl rounded-tl-none bg-secondary">
      <div ref={surface} className="absolute inset-0" aria-label="Virtual browser stream" />
      {!connected && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-white" role="status">
          Connecting to the virtual browser…
        </div>
      )}
      {controlError && <p role="alert" className="absolute start-4 bottom-4 rounded bg-card p-2 text-sm text-destructive">{controlError}</p>}
      {connected && ((canHost && !controlling) || soundBlocked) && (
        <div className="absolute bottom-3 end-3 flex gap-2">
          {canHost && !controlling && <Button variant="light" size="sm" onClick={() => takeControl()}>Take control</Button>}
          {soundBlocked && <Button variant="light" size="sm" onClick={() => client.unmute()}>Enable sound</Button>}
        </div>
      )}
    </div>
  );
}
