import { BadRequestException, NotFoundException } from '@nestjs/common';

export const notFound = (what: string) => new NotFoundException(`${what} não encontrado(a)`);
export const bad = (msg: string) => new BadRequestException(msg);
