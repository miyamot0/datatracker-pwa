import { execFileSync } from 'node:child_process';
import { access, copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { cargoPackageVersion, manifestWithVersion, msixVersion } from './msix-version.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputDir = path.join(root, '.tauri-pilot');
const executable = path.join(root, 'src-tauri', 'target', 'x86_64-pc-windows-msvc', 'release', 'datatracker-desktop.exe');
const manifest = path.join(root, 'src-tauri', 'msix', 'appxmanifest.xml');
const icon = path.join(root, 'public', 'icon-512.png');
const winapp = path.join(root, 'node_modules', '@microsoft', 'winappcli', 'dist', 'cli.js');

if (process.platform !== 'win32') {
  throw new Error('The MSIX pilot must be packaged on Windows.');
}

try {
  await access(winapp);
} catch (error) {
  throw new Error('WinApp CLI is missing. Install the optional @microsoft/winappcli dependency with yarn install.', { cause: error });
}
const packageJson = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const tauriConfig = JSON.parse(await readFile(path.join(root, 'src-tauri', 'tauri.conf.json'), 'utf8'));
const cargoVersion = cargoPackageVersion(await readFile(path.join(root, 'src-tauri', 'Cargo.toml'), 'utf8'));
if (tauriConfig.version !== '../package.json') {
  throw new Error('Tauri must use ../package.json as its version source.');
}
if (cargoVersion !== packageJson.version) {
  throw new Error(`Cargo package version ${cargoVersion} does not match package.json version ${packageJson.version}.`);
}
const stagedManifest = manifestWithVersion(await readFile(manifest, 'utf8'), packageJson.version);
const output = path.join(outputDir, `DataTracker-Desktop-${packageJson.version}.msix`);
const bundleOutput = path.join(outputDir, `DataTracker-Desktop-${packageJson.version}.msixbundle`);
if (process.argv.includes('--check')) {
  console.log('If packaging fails, do not submit any existing output from this version.');
  let targets;
  try {
    execFileSync('cargo', ['--version'], { stdio: 'ignore' });
    targets = execFileSync('rustup', ['target', 'list', '--installed'], { encoding: 'utf8' }).split(/\r?\n/);
  } catch (error) {
    throw new Error('Install Rust and rustup with the Windows MSVC toolchain before packaging.', { cause: error });
  }
  if (!targets.includes('x86_64-pc-windows-msvc')) {
    throw new Error('Install the Rust x64 Windows target: rustup target add x86_64-pc-windows-msvc');
  }
  console.log('MSIX preflight passed.');
  process.exit(0);
}

await mkdir(outputDir, { recursive: true });
const temporary = await mkdtemp(path.join(outputDir, 'stage-'));
const stage = path.join(temporary, 'package');
try {
  await mkdir(path.join(stage, 'Assets'), { recursive: true });
  await copyFile(executable, path.join(stage, 'datatracker-desktop.exe'));
  await writeFile(path.join(stage, 'appxmanifest.xml'), stagedManifest);
  for (const [name, size] of [['StoreLogo.png', 50], ['Square150x150Logo.png', 150], ['Square44x44Logo.png', 44]]) {
    await sharp(icon).resize(size, size).png().toFile(path.join(stage, 'Assets', name));
  }
  const bundleInput = path.join(temporary, 'bundle-input');
  await mkdir(bundleInput);
  const temporaryOutput = path.join(bundleInput, 'DataTracker-Desktop.msix');
  const temporaryBundle = path.join(temporary, 'DataTracker-Desktop.msixbundle');
  execFileSync(process.execPath, [
    winapp, 'pack', stage, '--manifest', path.join(stage, 'appxmanifest.xml'),
    '--output', temporaryOutput, '--no-sign',
  ], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, WINAPP_CLI_TELEMETRY_OPTOUT: '1' },
  });
  execFileSync(process.execPath, [
    winapp, 'tool', '--', 'makeappx', 'bundle', '/d', bundleInput,
    '/p', temporaryBundle, '/bv', msixVersion(packageJson.version),
  ], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, WINAPP_CLI_TELEMETRY_OPTOUT: '1' },
  });
  await rename(temporaryOutput, output);
  await rename(temporaryBundle, bundleOutput);
  console.log(`Created unsigned MSIX: ${output}`);
  console.log(`Created unsigned MSIX bundle: ${bundleOutput}`);
} finally {
  await rm(temporary, { recursive: true, force: true });
}
