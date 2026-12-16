export function msixVersion(version) {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(version);
  if (!match) {
    throw new Error(`MSIX requires a stable major.minor.patch version, received: ${version}`);
  }
  const [major, minor, patch] = match.slice(1).map(Number);
  if (major > 65534 || minor > 65535 || patch > 65535) {
    throw new Error(`Version components exceed MSIX limits after major increment: ${version}`);
  }
  return `${major + 1}.${minor}.${patch}.0`;
}

export function manifestWithVersion(manifest, version) {
  const identities = [...manifest.matchAll(/<Identity\b[^>]*\/?>/g)];
  if (identities.length !== 1) {
    throw new Error('Expected exactly one Identity element in the MSIX manifest.');
  }
  const identity = identities[0][0];
  const versions = [...identity.matchAll(/\bVersion\s*=\s*(["'])(.*?)\1/g)];
  if (versions.length !== 1) {
    throw new Error('Expected exactly one Version attribute on the MSIX Identity.');
  }
  const replacement = identity.replace(versions[0][0], `Version="${msixVersion(version)}"`);
  return manifest.replace(identity, replacement);
}

export function cargoPackageVersion(cargoToml) {
  const sections = [...cargoToml.matchAll(/^\[package\][ \t]*\r?\n([\s\S]*?)(?=^\[|(?![\s\S]))/gm)];
  if (sections.length !== 1) {
    throw new Error('Expected exactly one [package] section in Cargo.toml.');
  }
  const versions = [...sections[0][1].matchAll(/^version\s*=\s*"([^"]+)"\s*$/gm)];
  if (versions.length !== 1) {
    throw new Error('Expected exactly one package version in Cargo.toml.');
  }
  return versions[0][1];
}
