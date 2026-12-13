const path = require('node:path');
const fs = require('node:fs');

/**
 * Stamps the Fudging Slackers FS logo (build/icon.ico) and version strings directly into
 * Fudging Slacker Hud.exe on Windows without needing winCodeSign symlinks.
 */
exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;

  const exeName = `${context.packager.appInfo.productFilename}.exe`;
  const exePath = path.join(context.appOutDir, exeName);
  const icoPath = path.resolve(__dirname, '..', 'build', 'icon.ico');

  if (!fs.existsSync(exePath) || !fs.existsSync(icoPath)) {
    console.warn('[afterPack] Missing exe or icon.ico, skipping rcedit:', { exePath, icoPath });
    return;
  }

  try {
    const rceditMod = require('rcedit');
    const rcedit = typeof rceditMod === 'function' ? rceditMod : rceditMod.rcedit || rceditMod.default;
    console.log('[afterPack] Embedding FS icon.ico into', exePath);
    const editPromise = rcedit(exePath, {
      icon: icoPath,
      'version-string': {
        ProductName: 'Fudging Slacker Hud',
        FileDescription: 'Fudging Slacker Hud - Zwift Tactical HUD and Chase Overlay',
        CompanyName: 'Fudging Slackers',
        OriginalFilename: exeName,
      },
    });
    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('rcedit timed out after 30s')), 30_000)
    );
    await Promise.race([editPromise, timeoutPromise]);
    console.log('[afterPack] Embedded FS icon.ico into', exePath);
  } catch (err) {
    console.warn('[afterPack] rcedit warning:', err);
  }
};
