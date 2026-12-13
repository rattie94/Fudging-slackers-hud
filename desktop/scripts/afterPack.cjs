const path = require('node:path');
const fs = require('node:fs');

/**
 * Stamps the Fudging Slackers FS logo (build/icon.ico) and version strings directly into
 * Fudging Slacker Hud.exe using pure-JS `resedit` (works identically on Windows, macOS & Linux
 * with zero Wine or winCodeSign symlinks!).
 */
exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;

  const exeName = `${context.packager.appInfo.productFilename}.exe`;
  const exePath = path.join(context.appOutDir, exeName);
  const icoPath = path.resolve(__dirname, '..', 'build', 'icon.ico');

  if (!fs.existsSync(exePath) || !fs.existsSync(icoPath)) {
    console.warn('[afterPack] Missing exe or icon.ico, skipping icon embed:', { exePath, icoPath });
    return;
  }

  // Primary: cross-platform pure-JS resedit (zero external binaries, works on macOS, Linux & Windows)
  try {
    const ResEdit = require('resedit');
    const data = fs.readFileSync(exePath);
    const exe = ResEdit.NtExecutable.from(data, { ignoreCert: true });
    const res = ResEdit.NtExecutableResource.from(exe);

    const groups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
    const groupId = groups[0]?.id ?? 1;
    const groupLang = groups[0]?.lang ?? 1033;
    const iconFile = ResEdit.Data.IconFile.from(fs.readFileSync(icoPath));
    ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
      res.entries,
      groupId,
      groupLang,
      iconFile.icons.map((item) => item.data)
    );

    const viList = ResEdit.Resource.VersionInfo.fromEntries(res.entries);
    if (viList[0]) {
      viList[0].setStringValues(
        { lang: 1033, codepage: 1200 },
        {
          ProductName: 'Fudging Slacker Hud',
          FileDescription: 'Fudging Slacker Hud - Zwift Tactical HUD and Chase Overlay',
          CompanyName: 'Fudging Slackers',
          OriginalFilename: exeName,
        }
      );
      viList[0].outputToResourceEntries(res.entries);
    }

    res.outputResource(exe);
    const outBuf = Buffer.from(exe.generate());
    fs.writeFileSync(exePath, outBuf);
    console.log('[afterPack] Embedded FS icon.ico via pure-JS resedit into', exePath);
    return;
  } catch (err) {
    console.warn('[afterPack] resedit warning, falling back:', err);
  }

  // Fallback on native Windows: rcedit with 30s timeout
  if (process.platform === 'win32') {
    try {
      const rceditMod = require('rcedit');
      const rcedit =
        typeof rceditMod === 'function' ? rceditMod : rceditMod.rcedit || rceditMod.default;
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
      console.log('[afterPack] Embedded FS icon.ico via rcedit into', exePath);
    } catch (err) {
      console.warn('[afterPack] rcedit warning:', err);
    }
  }
};
