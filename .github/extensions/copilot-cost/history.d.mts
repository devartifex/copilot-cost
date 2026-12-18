import type { NormalizedCall } from "../../../src/otel/parser.js";

export function history(): { rows: NormalizedCall[]; eventsOnly: boolean };
