import { AppError } from "../errors/app-error.ts";

/** Raised only before any remote mutation request begins. Never use for a write timeout. */
export class PublicationNotSent extends AppError {
  readonly reason: string;
  constructor(reason = "publication_preflight_failed") {
    super("publication_not_sent", "publication was not sent");
    this.reason = /^[a-z][a-z0-9_]{0,63}$/.test(reason) ? reason : "publication_preflight_failed";
  }
}
