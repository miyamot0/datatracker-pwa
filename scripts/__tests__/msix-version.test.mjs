import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cargoPackageVersion, manifestWithVersion, msixVersion } from '../msix-version.mjs';

test('maps stable application versions into Store package versions', () => {
  assert.equal(msixVersion('0.5.16'), '1.5.16.0');
  assert.equal(msixVersion('1.2.3'), '2.2.3.0');
  assert.equal(msixVersion('65534.65535.65535'), '65535.65535.65535.0');
  for (const version of ['0.1', '01.2.3', '1.2.3-beta', '1.2.3+build', '65535.0.0', '0.65536.0', '0.0.65536']) {
    assert.throws(() => msixVersion(version));
  }
});

test('updates only the single manifest identity version', () => {
  const source = '<Package><Identity Name="Example" Version="0.5.16.0" Publisher="CN=Example" /><Other Version="1" /></Package>';
  assert.equal(manifestWithVersion(source, '0.5.17'),
    '<Package><Identity Name="Example" Version="1.5.17.0" Publisher="CN=Example" /><Other Version="1" /></Package>');
  assert.throws(() => manifestWithVersion('<Package/>', '0.5.16'));
  assert.throws(() => manifestWithVersion('<Identity Version="1"/><Identity Version="2"/>', '0.5.16'));
  assert.throws(() => manifestWithVersion('<Identity Name="Example"/>', '0.5.16'));
  assert.throws(() => manifestWithVersion('<Identity Version="1" Version="2"/>', '0.5.16'));
});

test('reads the Cargo package version without confusing dependency versions', () => {
  assert.equal(cargoPackageVersion('[package]\r\nname = "app"\r\nversion = "0.5.16"\r\n\r\n[dependencies]\r\nother = "2"\r\n'), '0.5.16');
  assert.throws(() => cargoPackageVersion('[package]\nname = "app"\n[dependencies]\nversion = "2"\n'));
});
