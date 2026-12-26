/**
 * Minimal browser-global stubs for pdfjs-dist under Node/serverless.
 *
 * `pdf-parse` v2 is built on pdfjs-dist, whose module init references the
 * DOMMatrix / Path2D / ImageData globals. In the browser they exist; in
 * Node they don't, and the ReferenceError kills the dynamic import before
 * any text extraction runs. On Vercel the optional `@napi-rs/canvas`
 * package pdfjs would otherwise use is not traced into the function
 * bundle either ("Cannot find module '@napi-rs/canvas'").
 *
 * Text extraction never actually renders pages, so lightweight stubs that
 * satisfy pdfjs's feature checks are enough. Real implementations are
 * left untouched when present (local dev with canvas installed).
 */

interface DomMatrixInit {
  a?: number;
  b?: number;
  c?: number;
  d?: number;
  e?: number;
  f?: number;
}

class DOMMatrixStub {
  a = 1;
  b = 0;
  c = 0;
  d = 1;
  e = 0;
  f = 0;

  constructor(init?: DomMatrixInit | number[] | string) {
    if (Array.isArray(init)) {
      const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = init;
      this.a = a;
      this.b = b;
      this.c = c;
      this.d = d;
      this.e = e;
      this.f = f;
    } else if (init && typeof init === 'object') {
      this.a = init.a ?? this.a;
      this.b = init.b ?? this.b;
      this.c = init.c ?? this.c;
      this.d = init.d ?? this.d;
      this.e = init.e ?? this.e;
      this.f = init.f ?? this.f;
    }
    // String ("matrix(...)") parsing is unused by text extraction; the
    // identity matrix is a safe stand-in.
  }

  static fromFloat32Array(array: ArrayLike<number>): DOMMatrixStub {
    return new DOMMatrixStub(Array.from({ length: 6 }, (_, i) => array[i] ?? 0));
  }

  static fromFloat64Array(array: ArrayLike<number>): DOMMatrixStub {
    return DOMMatrixStub.fromFloat32Array(array);
  }

  static fromString(_value: string): DOMMatrixStub {
    return new DOMMatrixStub();
  }

  multiply(other: DomMatrixInit): DOMMatrixStub {
    const { a, b, c, d, e, f } = this;
    const oa = other.a ?? 1;
    const ob = other.b ?? 0;
    const oc = other.c ?? 0;
    const od = other.d ?? 1;
    const oe = other.e ?? 0;
    const of = other.f ?? 0;
    this.a = a * oa + c * ob;
    this.b = b * oa + d * ob;
    this.c = a * oc + c * od;
    this.d = b * oc + d * od;
    this.e = a * oe + c * of + e;
    this.f = b * oe + d * of + f;
    return this;
  }

  translate(x = 0, y = 0): DOMMatrixStub {
    return this.multiply({ a: 1, b: 0, c: 0, d: 1, e: x, f: y });
  }

  scale(sx = 1, sy = sx): DOMMatrixStub {
    return this.multiply({ a: sx, b: 0, c: 0, d: sy, e: 0, f: 0 });
  }

  rotate(angle = 0): DOMMatrixStub {
    const rad = (angle * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    return this.multiply({ a: cos, b: sin, c: -sin, d: cos, e: 0, f: 0 });
  }

  invert(): DOMMatrixStub {
    return new DOMMatrixStub();
  }

  toFloat32Array(): Float32Array {
    return new Float32Array([this.a, this.b, this.c, this.d, this.e, this.f]);
  }

  toFloat64Array(): Float64Array {
    return new Float64Array([this.a, this.b, this.c, this.d, this.e, this.f]);
  }

  toString(): string {
    return `matrix(${this.a}, ${this.b}, ${this.c}, ${this.d}, ${this.e}, ${this.f})`;
  }
}

class Path2DStub {
  moveTo(): void {}
  lineTo(): void {}
  bezierCurveTo(): void {}
  quadraticCurveTo(): void {}
  arc(): void {}
  arcTo(): void {}
  ellipse(): void {}
  rect(): void {}
  roundRect(): void {}
  addPath(): void {}
  closePath(): void {}
}

class ImageDataStub {
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
  readonly colorSpace = 'srgb';

  constructor(dataOrWidth: Uint8ClampedArray | number, height?: number, width?: number) {
    if (typeof dataOrWidth === 'number') {
      this.width = dataOrWidth;
      this.height = height ?? 0;
      this.data = new Uint8ClampedArray(this.width * this.height * 4);
    } else {
      this.data = dataOrWidth;
      this.width = width ?? 0;
      this.height = height ?? 0;
    }
  }
}

const globals = globalThis as unknown as Record<string, unknown>;

/**
 * Install the stubs when the runtime lacks them. Call this immediately
 * before dynamically importing pdf-parse so installation does not depend
 * on side-effect import ordering in the bundle.
 */
export function ensurePdfPolyfills(): void {
  if (typeof globals.DOMMatrix === 'undefined') {
    globals.DOMMatrix = DOMMatrixStub;
  }
  if (typeof globals.Path2D === 'undefined') {
    globals.Path2D = Path2DStub;
  }
  if (typeof globals.ImageData === 'undefined') {
    globals.ImageData = ImageDataStub;
  }
}

ensurePdfPolyfills();
