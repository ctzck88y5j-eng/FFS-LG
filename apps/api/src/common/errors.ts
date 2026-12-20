import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';

export const notFound = (what: string) => new NotFoundException(`${what} não encontrado(a)`);
export const bad = (msg: string) => new BadRequestException(msg);
export const forbidden = (msg: string) => new ForbiddenException(msg);
