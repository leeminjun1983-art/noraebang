import { z } from 'zod';
import { DEFAULT_FEATURES, FEATURE_NAMES, type FeatureFlags } from '../public/features';

/** Strict schema for the operator's feature switches; the defaults are the shared plain data. */
export const FeatureFlagsSchema = z.object(
  Object.fromEntries(FEATURE_NAMES.map((name) => [name, z.boolean().default(DEFAULT_FEATURES[name])])) as { [K in keyof FeatureFlags]: z.ZodDefault<z.ZodBoolean> },
);
