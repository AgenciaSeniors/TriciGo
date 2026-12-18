import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { OSM_CATEGORIES, mapOsmCategoryToTricigo } from '../osmCategory';

describe('R2 shared OSM category vocabulary', () => {
  it('matches every OSM rule in the POI sync source of truth', () => {
    const source = JSON.parse(readFileSync(new URL('../../../../scripts/sync-pois/categories.json', import.meta.url), 'utf8'));
    expect(Object.fromEntries(OSM_CATEGORIES)).toEqual(source.osm);
    for (const [rule, category] of Object.entries(source.osm)) {
      const [osmClass, osmType] = rule.split('=');
      expect(mapOsmCategoryToTricigo(osmClass, osmType === '*' ? 'unlisted_type' : osmType)).toBe(category);
    }
  });

  it('classifies the eight shortcuts using explicit OSM class and type', () => {
    expect(mapOsmCategoryToTricigo('amenity', 'bus_station')).toBe('transport');
    expect(mapOsmCategoryToTricigo('amenity', 'hospital')).toBe('hospital');
    expect(mapOsmCategoryToTricigo('amenity', 'pharmacy')).toBe('pharmacy');
    expect(mapOsmCategoryToTricigo('amenity', 'restaurant')).toBe('restaurant');
    expect(mapOsmCategoryToTricigo('tourism', 'hotel')).toBe('hotel');
    expect(mapOsmCategoryToTricigo('leisure', 'park')).toBe('park');
    expect(mapOsmCategoryToTricigo('amenity', 'bank')).toBe('bank');
    expect(mapOsmCategoryToTricigo('amenity', 'cafe')).toBe('cafe');
  });

  it('prefers exact rules over class wildcards, as the POI sync does', () => {
    expect(mapOsmCategoryToTricigo('leisure', 'marina')).toBe('transport');
    expect(mapOsmCategoryToTricigo('leisure', 'unlisted_type')).toBe('park');
    expect(mapOsmCategoryToTricigo('healthcare', 'pharmacy')).toBe('pharmacy');
    expect(mapOsmCategoryToTricigo('healthcare', 'unlisted_type')).toBe('hospital');
    expect(mapOsmCategoryToTricigo('office', 'diplomatic')).toBe('embassy');
    expect(mapOsmCategoryToTricigo('office', null)).toBe('gov');
  });

  it('never infers a category from a type in an unknown or absent class', () => {
    expect(mapOsmCategoryToTricigo('highway', 'residential')).toBeNull();
    expect(mapOsmCategoryToTricigo('unknown', 'bus_station')).toBeNull();
    expect(mapOsmCategoryToTricigo('amenity', 'unknown')).toBeNull();
    expect(mapOsmCategoryToTricigo(undefined, 'bank')).toBeNull();
    expect(mapOsmCategoryToTricigo(null, null)).toBeNull();
    expect(mapOsmCategoryToTricigo('constructor', '__proto__')).toBeNull();
  });
});
