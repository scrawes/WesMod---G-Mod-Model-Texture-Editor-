import express from 'express';
import { createServer as createViteServer } from 'vite';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import JSZip from 'jszip';

const execFileAsync = promisify(execFile);

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '50mb' }));

  app.post('/api/local-compile', async (req, res) => {
    try {
      const { gmodBinPath, modelId, zipBase64 } = req.body as {
        gmodBinPath?: string;
        modelId?: string;
        zipBase64?: string;
      };

      if (process.platform !== 'win32') {
        res.status(400).json({
          message:
            'Valve studiomdl.exe yalnızca Windows üzerinde çalışır. ZIP paketini indirip Windows PC’nde compile_and_pack.bat dosyasını çalıştırabilirsin.',
        });
        return;
      }

      if (!gmodBinPath || !modelId || !zipBase64) {
        res.status(400).json({ message: 'Eksik derleme parametreleri.' });
        return;
      }

      const studiomdl = path.join(gmodBinPath, 'studiomdl.exe');
      if (!fs.existsSync(studiomdl)) {
        res.status(400).json({
          message: `studiomdl.exe bulunamadı: ${studiomdl}`,
        });
        return;
      }

      const safeModelId = modelId.replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase();
      const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gmod-forge-'));
      const zip = await JSZip.loadAsync(Buffer.from(zipBase64, 'base64'));

      for (const [relPath, entry] of Object.entries(zip.files)) {
        const dest = path.resolve(workDir, relPath);
        if (!dest.startsWith(workDir)) continue;
        if (entry.dir) {
          fs.mkdirSync(dest, { recursive: true });
        } else {
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          fs.writeFileSync(dest, await entry.async('nodebuffer'));
        }
      }

      const qcPath = path.join(workDir, safeModelId, 'source_compile', `${safeModelId}.qc`);
      const gameDir = path.resolve(gmodBinPath, '..', 'garrysmod');
      const { stdout, stderr } = await execFileAsync(studiomdl, [
        '-game',
        gameDir,
        '-nop4',
        qcPath,
      ]);

      const gmad = path.join(gmodBinPath, 'gmad.exe');
      const addonFolder = path.join(workDir, safeModelId);
      const outGma = path.join(workDir, `${safeModelId}.gma`);
      if (fs.existsSync(gmad)) {
        await execFileAsync(gmad, ['create', '-folder', addonFolder, '-out', outGma]);
      }

      res.json({
        message: `Derleme tamamlandı. Çıktı klasörü: ${addonFolder}`,
        log: `${stdout}\n${stderr}`.trim(),
      });
    } catch (err) {
      res.status(500).json({
        message: err instanceof Error ? err.message : 'Yerel derleme sırasında hata oluştu.',
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`GMod Model Forge server listening on port ${port}`);
  });
}

startServer();
