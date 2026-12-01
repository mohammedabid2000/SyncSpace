import { WsAdapter } from '@nestjs/platform-ws';
import * as http from 'http';

export class RoomWsAdapter extends WsAdapter {
  ensureHttpServerExists(
    port: number,
    httpServer: any = http.createServer(),
  ): any {
    const httpServers = (this as any).httpServersRegistry as Map<number, any>;
    if (httpServers.has(port)) {
      return httpServer;
    }
    httpServers.set(port, httpServer);

    const upgradeListener = (request: any, socket: any, head: any) => {
      let pathname: string;
      try {
        const baseUrl = 'ws://' + (request.headers.host || 'localhost') + '/';
        pathname = new URL(request.url, baseUrl).pathname;
      } catch {
        return (this as any).abortUpgrade(socket, 400);
      }

      let client: any;
      try {
        const wsServersCollection =
          ((this as any).wsServersRegistry.get(port) as any[]) || [];
        let isRequestDelegated = false;

        for (const wsServer of wsServersCollection) {
          const isMatch =
            pathname === wsServer.path ||
            (wsServer.path &&
              wsServer.path !== '/' &&
              pathname.startsWith(wsServer.path + '/')) ||
            (wsServer.path === '/' && pathname.startsWith('/rooms'));

          if (isMatch) {
            if ((this as any).closingServers.has(wsServer)) {
              (this as any).abortUpgrade(socket, 503);
              isRequestDelegated = true;
              break;
            }
            wsServer.handleUpgrade(request, socket, head, (ws: any) => {
              client = ws;
              wsServer.emit('connection', ws, request);
            });
            isRequestDelegated = true;
            break;
          }
        }

        if (!isRequestDelegated) {
          socket.destroy();
        }
      } catch (err) {
        this.logger.error(err);
        if (client) {
          client.terminate();
        } else {
          (this as any).abortUpgrade(socket, 500);
        }
      }
    };

    httpServer.on('upgrade', upgradeListener);
    ((this as any).upgradeListenersRegistry as Map<number, any>).set(
      port,
      upgradeListener,
    );
    return httpServer;
  }
}
