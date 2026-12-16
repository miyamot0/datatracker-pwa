import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputDir = path.join(root, '.tauri-pilot');
const executable = path.join(root, 'src-tauri', 'target', 'x86_64-pc-windows-msvc', 'release', 'datatracker-desktop.exe');
const manifest = path.join(root, 'src-tauri', 'msix', 'appxmanifest.xml');
const icon = path.join(root, 'public', 'icon-512.png');
const winapp = path.join(root, 'node_modules', '@microsoft', 'winappcli', 'dist', 'cli.js');

if (process.platform !== 'win32') {
  throw new Error('The MSIX pilot must be packaged on Windows.');
}

await mkdir(outputDir, { recursive: true });
const stage = await mkdtemp(path.join(outputDir, 'stage-'));
try {
  await mkdir(path.join(stage, 'Assets'));
  await copyFile(executable, path.join(stage, 'datatracker-desktop.exe'));
  await copyFile(manifest, path.join(stage, 'appxmanifest.xml'));
  for (const [name, size] of [['StoreLogo.png', 50], ['Square150x150Logo.png', 150], ['Square44x44Logo.png', 44]]) {
    await sharp(icon).resize(size, size).png().toFile(path.join(stage, 'Assets', name));
  }
  execFileSync(process.execPath, [
    winapp, 'pack', stage, '--manifest', path.join(stage, 'appxmanifest.xml'),
    '--output', path.join(outputDir, 'DataTracker-Desktop.msix'), '--no-sign',
  ], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, WINAPP_CLI_TELEMETRY_OPTOUT: '1' },
  });
} finally {
  await rm(stage, { recursive: true, force: true });
}
