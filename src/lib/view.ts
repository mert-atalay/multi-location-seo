// Formatting helpers for the templates. All facts still come from the engine.

import { currencyFor } from "../../engine/jsonld";
import { loadSite } from "../../engine/site";
import type { Location } from "../../engine/types";

export const site = loadSite();
export const brand = site.dataset.brand;

export function priceFrom(location: Location, amount: number | undefined): string | undefined {
  if (amount === undefined) return undefined;
  const currency = currencyFor(site, location);
  if (!currency) return `From ${amount}`;
  const formatted = new Intl.NumberFormat(site.config.site.locale, { style: "currency", currency, minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 }).format(amount);
  return `From ${formatted}`;
}

export function cityLine(location: Location): string {
  return `${location.city}, ${location.region} ${location.postalCode}`;
}

export function locationById(id: string | undefined): Location {
  const location = site.dataset.locations.find((l) => l.id === id);
  if (!location) throw new Error(`No location with id "${id}"`);
  return location;
}

export function serviceById(id: string | undefined) {
  const service = site.dataset.services.find((s) => s.id === id);
  if (!service) throw new Error(`No service with id "${id}"`);
  return service;
}

/** Split text into paragraphs on blank lines. */
export function paragraphs(text: string): string[] {
  return text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
}
