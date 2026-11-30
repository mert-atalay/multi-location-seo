// Column order for the data files. `mlseo init` and `mlseo gbp import` write these headers.

export const LOCATION_COLUMNS = [
  "id", "slug", "name", "status", "opens_on", "street", "unit", "city", "region", "region_name", "postal_code", "country",
  "lat", "lng", "phone", "email", "hours", "special_hours", "neighbourhood", "local_intro", "directions", "parking", "manager",
  "photo", "photo_alt", "place_id", "profiles", "booking_url", "announcement", "announcement_expires", "verified_on", "review_by", "redirect_to",
];

export const SERVICE_COLUMNS = ["id", "slug", "name", "summary", "description", "duration"];
export const OFFERING_COLUMNS = ["location_id", "service_id", "price_from", "local_note"];
export const FAQ_COLUMNS = ["scope", "question", "answer"];
