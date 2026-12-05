import { Test, TestingModule } from '@nestjs/testing';
import { DockerService } from '../docker/docker.service.js';
import { NekoService } from './neko.service.js';

describe('NekoService', () => {
  it('starts Neko on the proxy network without exposing its HTTP port', async () => {
    const startContainer = vi.fn().mockResolvedValue('container-id');
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NekoService,
        { provide: DockerService, useValue: { startContainer } },
      ],
    }).compile();
    const service = module.get(NekoService);

    await expect(service.startLocal(8180, 55000, 1234567, 'owner', 'viewer')).resolves.toBe(
      'container-id',
    );

    expect(startContainer).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'syncspace-neko-1234567',
        Env: expect.arrayContaining([
          'NEKO_SERVER_PATH_PREFIX=/neko/1234567',
          'NEKO_SERVER_PROXY=true',
        ]),
        HostConfig: expect.objectContaining({
          NetworkMode: 'syncspace-neko',
          PortBindings: { '55000/udp': [{ HostPort: '55000' }] },
        }),
      }),
    );
  });
});
