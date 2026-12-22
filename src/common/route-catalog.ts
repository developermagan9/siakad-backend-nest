import { Injectable, RequestMethod, type OnApplicationBootstrap } from '@nestjs/common'
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants'
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core'
import { ROUTE_OP, ROUTE_TAG, type RouteOp } from './route'

export interface CatalogRoute {
  method: string
  path: string
  pattern: RegExp
  op?: RouteOp
  tag?: string
}

const join = (...parts: string[]) =>
  '/' +
  parts
    .flatMap((p) => p.split('/'))
    .filter(Boolean)
    .join('/')

const first = (v: unknown) => (Array.isArray(v) ? String(v[0] ?? '') : String(v ?? ''))

const toPattern = (path: string) =>
  new RegExp(`^${path.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/:[A-Za-z]+/g, '[^/]+')}/?$`)

@Injectable()
export class RouteCatalog implements OnApplicationBootstrap {
  routes: CatalogRoute[] = []

  constructor(
    private readonly discovery: DiscoveryService,
    private readonly scanner: MetadataScanner,
    private readonly reflector: Reflector,
  ) {}

  onApplicationBootstrap() {
    this.routes = []
    for (const wrapper of this.discovery.getControllers()) {
      const { instance, metatype } = wrapper
      if (!instance || !metatype) continue
      const base = first(Reflect.getMetadata(PATH_METADATA, metatype))
      const ctrlTag = this.reflector.get<string>(ROUTE_TAG, metatype)
      const proto = Object.getPrototypeOf(instance)
      for (const name of this.scanner.getAllMethodNames(proto)) {
        const handler = proto[name]
        const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined
        if (method === undefined) continue
        const path = join(base, first(Reflect.getMetadata(PATH_METADATA, handler)))
        const op = this.reflector.get<RouteOp>(ROUTE_OP, handler)
        this.routes.push({
          method: RequestMethod[method],
          path,
          pattern: toPattern(path),
          op,
          tag: op?.tag ?? ctrlTag,
        })
      }
    }
  }

  methodsFor(path: string) {
    return this.routes.filter((r) => r.pattern.test(path)).map((r) => r.method)
  }
}
