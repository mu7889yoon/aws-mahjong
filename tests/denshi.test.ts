import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { DENSHI_TILE_IDS, generateAll, generateDenshiFilename } from '../src/generator';
import { TileConfig } from '../src/types';

const temporaryDirectories: string[] = [];

async function createFixture(): Promise<{ outputDir: string; config: TileConfig }> {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aws-mahjong-denshi-'));
  temporaryDirectories.push(tempDir);
  const outputDir = path.join(tempDir, 'output');
  const iconPath = path.join(tempDir, 'icon.svg');
  await fs.writeFile(iconPath, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="#ff9900"/></svg>');
  const config = JSON.parse(await fs.readFile(path.resolve(__dirname, '../tile-config.json'), 'utf8')) as TileConfig;
  config.tiles.forEach(entry => { entry.awsService.iconPath = iconPath; });
  return { outputDir, config };
}

function gifDimensions(data: Buffer): { width: number; height: number } {
  expect(data.subarray(0, 3).toString('ascii')).toBe('GIF');
  return { width: data.readUInt16LE(6), height: data.readUInt16LE(8) };
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map(dir => fs.rm(dir, { recursive: true, force: true })));
});

describe('電脳麻将向けGIF生成', () => {
  it('34種を牌IDどおりの160x224透過GIFで出力し、裏面を同梱する', async () => {
    const { outputDir, config } = await createFixture();
    const result = await generateAll(config, outputDir, 'gif', { denshi: true });

    expect(result.success).toBe(true);
    expect(result.generated).toBe(34);
    expect(result.failed).toBe(0);
    expect(result.format).toBe('gif');

    const filenames = await fs.readdir(outputDir);
    expect(filenames.filter(name => name.endsWith('.gif')).sort()).toEqual(
      [...config.tiles.map(generateDenshiFilename), 'pai.gif'].sort()
    );
    expect(filenames).toContain('tiles-manifest.json');
    expect(filenames).toContain('Majiang-LICENSE.txt');

    const face = await fs.readFile(path.join(outputDir, 'm4.gif'));
    expect(gifDimensions(face)).toEqual({ width: 160, height: 224 });
    const controlExtension = face.indexOf(Buffer.from([0x21, 0xf9, 0x04]));
    expect(controlExtension).toBeGreaterThanOrEqual(0);
    expect(face[controlExtension + 3] & 1).toBe(1);

    const pinnedBack = await fs.readFile(path.resolve(__dirname, '../assets/denshimajan/pai.gif'));
    expect(await fs.readFile(path.join(outputDir, 'pai.gif'))).toEqual(pinnedBack);
    expect(await fs.readFile(path.join(outputDir, 'Majiang-LICENSE.txt'), 'utf8')).toContain('Copyright (c) 2017 Satoshi Kobayashi');
    expect(gifDimensions(pinnedBack)).toEqual({ width: 80, height: 112 });

    const manifest = JSON.parse(await fs.readFile(path.join(outputDir, 'tiles-manifest.json'), 'utf8'));
    expect(manifest.backImagePath).toBe(path.join(outputDir, 'pai.gif'));
    expect(manifest.tiles.find((tile: { id: string }) => tile.id === '4m').filePath).toBe(path.join(outputDir, 'm4.gif'));
  });

  it('標準34種がそろわない設定は出力前に失敗する', async () => {
    const { outputDir, config } = await createFixture();
    config.tiles = config.tiles.filter(entry => entry.id !== DENSHI_TILE_IDS[0]);
    const result = await generateAll(config, outputDir, 'gif', { denshi: true });

    expect(result.success).toBe(false);
    expect(result.generated).toBe(0);
    await expect(fs.readdir(outputDir)).rejects.toThrow();
  });
});
