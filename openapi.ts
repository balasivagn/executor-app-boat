import type { OpenapiToolNamesOptions } from "apps/openapi";

export const boatOpenapiOptions = {
  source: { url: "https://docs.boat.dev/openapi/boat-v1.yaml" },
  allowedOrigin: "https://boat.dev",
  securitySchemes: {
    BoatBearerAuth: {
      type: "http",
      scheme: "bearer",
    },
  },
  methods: {
    apiKey: [
      {
        scheme: "BoatBearerAuth",
        field: "token",
        part: "value",
        prefix: "",
      },
    ],
  },
  oauth: [],
} satisfies OpenapiToolNamesOptions;
