import Decimal from 'decimal.js';
import { dec } from '../../common/util';

/** Distribui uma quantidade separada pelas reservas (já ordenadas: encomendas mais antigas primeiro). */
export function distribute(picked: Decimal.Value, reserved: Decimal.Value[]): Decimal[] {
  let left = Decimal.max(dec(picked), 0);
  return reserved.map((r) => {
    const take = Decimal.min(left, dec(r));
    left = left.minus(take);
    return take;
  });
}
