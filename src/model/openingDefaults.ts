import type { Door, Id, Opening, Window } from './types';

/** Default door and window sizes, shared by the 3D and 2D tools. */
export function newOpening(kind: 'door' | 'window', wallId: Id, style: string, id: string): Opening {
  if (kind === 'door') {
    const garage = style === 'garage';
    const dbl = style === 'double' || style === 'sliding';
    return {
      id,
      kind: 'door',
      wallId,
      offset: 0,
      width: garage ? 2.44 : dbl ? 1.52 : 0.914,
      height: garage ? 2.13 : 2.08,
      sill: 0,
      frameMaterialId: 'trim-black',
      style: style as Door['style'],
      hinge: 'start',
      open: false,
      leafMaterialId: garage ? 'garage-door' : 'door-int',
    };
  }
  return {
    id,
    kind: 'window',
    wallId,
    offset: 0,
    width: 1.07,
    height: 1.37,
    sill: 0.9,
    frameMaterialId: 'frame-black',
    style: style as Window['style'],
    muntinCols: 2,
    muntinRows: 3,
  };
}
