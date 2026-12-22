import { Controller, Delete, Get, Param, Patch, Post, Req, Res } from '@nestjs/common'
import type { Request, Response } from 'express'
import { z } from 'zod'
import { JsonBody } from '../common/body.decorator'
import { Caller } from '../common/caller.decorator'
import { P } from '../common/permissions'
import type { Principal } from '../common/principal'
import { API, Perm, Route, Tag } from '../common/route'
import { CreateRoleRequest, Permission, RoleDetail, UpdateRoleRequest } from './roles.schemas'
import { RolesService } from './roles.service'

const read = Perm(P.roleRead)
const write = Perm(P.roleRead, P.roleWrite)

@Controller(`${API}/roles`)
@Tag('Roles')
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @Get()
  @Route({ id: 'listRoles', summary: 'Daftar peran', access: read, response: z.array(RoleDetail) })
  list() {
    return this.roles.list()
  }

  @Post()
  @Route({
    id: 'createRole',
    summary: 'Tambah peran kustom',
    access: write,
    body: CreateRoleRequest,
    response: RoleDetail,
    status: 201,
    errors: [409],
  })
  async create(
    @Caller() actor: Principal,
    @JsonBody(CreateRoleRequest) body: z.infer<typeof CreateRoleRequest>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const role = await this.roles.create(actor, body)
    res.setHeader('Location', `${req.path}/${role.id}`)
    return role
  }

  @Get(':id')
  @Route({ id: 'getRole', summary: 'Detail peran', access: read, response: RoleDetail })
  get(@Param('id') id: string) {
    return this.roles.get(id)
  }

  @Patch(':id')
  @Route({
    id: 'updateRole',
    summary: 'Ubah peran kustom (berlaku langsung untuk semua pemegang peran)',
    access: write,
    body: UpdateRoleRequest,
    response: RoleDetail,
    errors: [409],
  })
  update(
    @Caller() actor: Principal,
    @Param('id') id: string,
    @JsonBody(UpdateRoleRequest) body: z.infer<typeof UpdateRoleRequest>,
  ) {
    return this.roles.update(actor, id, body)
  }

  @Delete(':id')
  @Route({
    id: 'deleteRole',
    summary: 'Hapus peran kustom yang tidak dipakai',
    access: write,
    errors: [409],
  })
  async delete(@Caller() actor: Principal, @Param('id') id: string) {
    await this.roles.delete(actor, id)
  }
}

@Controller(API)
export class PermissionsController {
  constructor(private readonly roles: RolesService) {}

  @Get('permissions')
  @Route({
    id: 'listPermissions',
    summary: 'Katalog izin',
    access: read,
    tag: 'Roles',
    response: z.array(Permission),
  })
  list() {
    return this.roles.permissions()
  }
}
