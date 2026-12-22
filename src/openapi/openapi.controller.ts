import { Controller, Get, Header, Inject } from '@nestjs/common'
import { API } from '../common/route'
import { RouteCatalog } from '../common/route-catalog'
import { CONFIG, type AppConfig } from '../config/config'
import { buildOpenApi } from './openapi'

const SWAGGER_UI = `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>SIAKAD API - Swagger UI</title>
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css" />
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
  <script>
    window.onload = function () {
      SwaggerUIBundle({
        url: '/v3/api-docs',
        dom_id: '#swagger-ui',
        presets: [SwaggerUIBundle.presets.apis, SwaggerUIBundle.SwaggerUIStandalonePreset],
        layout: 'BaseLayout'
      });
    };
  </script>
</body>
</html>`

const sortKeys = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(sortKeys)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]),
        )
      : v

@Controller()
export class OpenApiController {
  private doc?: string

  constructor(
    private readonly catalog: RouteCatalog,
    @Inject(CONFIG) private readonly cfg: AppConfig,
  ) {}

  @Get('v3/api-docs')
  @Header('Content-Type', 'application/json; charset=utf-8')
  apiDocs() {
    this.doc ??= JSON.stringify(
      sortKeys(buildOpenApi(this.catalog.routes, this.cfg.info.version)),
      null,
      2,
    )
    return this.doc
  }

  @Get(['swagger-ui.html', `${API}/swagger`])
  @Header('Content-Type', 'text/html; charset=utf-8')
  swaggerUi() {
    return SWAGGER_UI
  }
}
