import type { operations, paths as GeneratedPaths } from './generated/schema';

/**
 * `contacts.update` accepts a JSON string map (the backend combines the identifier with
 * `updateContactFieldRequest = z.record(z.string(), z.string())`). The generated types currently
 * lose that record's body. Keep the correction here so regenerating schema.ts cannot erase it.
 * Remove this override when the backend's generated OpenAPI includes the request body.
 */
type UpdateContactOperation = Omit<operations['contacts.update'], 'requestBody'> & {
  requestBody: {
    content: { 'application/json': Record<string, string> };
  };
};

export type paths = Omit<GeneratedPaths, '/v1/contacts/{identifier}'> & {
  '/v1/contacts/{identifier}': Omit<GeneratedPaths['/v1/contacts/{identifier}'], 'patch'> & {
    patch: UpdateContactOperation;
  };
};
