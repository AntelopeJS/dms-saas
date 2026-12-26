/**
 * Limits applied to public registration extras before hooks receive them.
 * Registration answers 400 above them, with
 * `saas.errors.registration.extras_too_large` for the bytes and
 * `extras_too_complex` for the keys and the depth. Extras that are not an
 * object, or that hold a key `__proto__`, `constructor` or `prototype`, get
 * `extras_invalid`.
 */
export interface RegistrationExtrasLimits {
  maxSerialisedBytes: number;
  maxKeys: number;
  maxDepth: number;
}

/** Bounds consumers can apply before sending registration extras. */
export const REGISTRATION_EXTRAS_LIMITS: RegistrationExtrasLimits = {
  maxSerialisedBytes: 4096,
  maxKeys: 64,
  maxDepth: 4,
};
