import { haversineDistanceKm } from '../shared/rules';
import type { LatLng } from '../shared/types';

export interface GeoRadiusMatch {
  member: string;
  location: LatLng;
  distanceKm: number;
}

export interface RemoteGeoMirror {
  geoAdd(member: string, location: LatLng): void;
  geoRemove(member: string): void;
  clearGeo(): void;
}

/**
 * In-memory spatial index implementing Redis GEO semantics (GEOADD, GEOREM, GEOPOS, GEORADIUS).
 * Optionally mirrors every spatial update live to Redis (e.g., Upstash) via attachRemote().
 */
export class GeoIndex {
  private readonly members = new Map<string, LatLng>();
  private remote: RemoteGeoMirror | null = null;

  attachRemote(remote: RemoteGeoMirror | null): void {
    this.remote = remote;
  }

  geoAdd(member: string, location: LatLng): void {
    this.members.set(member, { lat: location.lat, lng: location.lng });
    this.remote?.geoAdd(member, location);
  }

  geoRemove(member: string): boolean {
    const deleted = this.members.delete(member);
    if (deleted) {
      this.remote?.geoRemove(member);
    }
    return deleted;
  }

  geoPos(member: string): LatLng | null {
    const loc = this.members.get(member);
    return loc ? { ...loc } : null;
  }

  geoRadius(center: LatLng, radiusKm: number, limit = 50): GeoRadiusMatch[] {
    const matches: GeoRadiusMatch[] = [];
    for (const [member, location] of this.members.entries()) {
      const distanceKm = haversineDistanceKm(center, location);
      if (distanceKm <= radiusKm) {
        matches.push({ member, location: { ...location }, distanceKm });
      }
    }
    matches.sort((a, b) => a.distanceKm - b.distanceKm);
    return matches.slice(0, limit);
  }

  entries(): Array<{ id: string; location: LatLng }> {
    return Array.from(this.members.entries()).map(([id, location]) => ({
      id,
      location: { ...location },
    }));
  }

  clear(): void {
    this.members.clear();
    this.remote?.clearGeo();
  }

  size(): number {
    return this.members.size;
  }
}

export const riderGeoIndex = new GeoIndex();
