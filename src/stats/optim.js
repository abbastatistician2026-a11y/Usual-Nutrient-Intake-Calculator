// Numerical optimisation: Brent (1-D), Nelder–Mead and BFGS (numerical gradient),
// plus a numerical Hessian for standard errors.

/** Brent's method: minimise f on [a, b]. */
export function brent(f, a, b, tol = 1e-10, maxIter = 300) {
  const CG = 0.3819660112501051;
  let x = a + CG * (b - a), w = x, v = x;
  let fx = f(x), fw = fx, fv = fx;
  let d = 0, e = 0;
  for (let it = 0; it < maxIter; it++) {
    const xm = 0.5 * (a + b);
    const tol1 = tol * Math.abs(x) + 1e-12, tol2 = 2 * tol1;
    if (Math.abs(x - xm) <= tol2 - 0.5 * (b - a)) break;
    let useGolden = true;
    if (Math.abs(e) > tol1) {
      let r = (x - w) * (fx - fv);
      let q = (x - v) * (fx - fw);
      let p = (x - v) * q - (x - w) * r;
      q = 2 * (q - r);
      if (q > 0) p = -p;
      q = Math.abs(q);
      const etemp = e;
      e = d;
      if (!(Math.abs(p) >= Math.abs(0.5 * q * etemp) || p <= q * (a - x) || p >= q * (b - x))) {
        d = p / q;
        const u = x + d;
        if (u - a < tol2 || b - u < tol2) d = xm - x >= 0 ? tol1 : -tol1;
        useGolden = false;
      }
    }
    if (useGolden) {
      e = x >= xm ? a - x : b - x;
      d = CG * e;
    }
    const u = Math.abs(d) >= tol1 ? x + d : x + (d >= 0 ? tol1 : -tol1);
    const fu = f(u);
    if (fu <= fx) {
      if (u >= x) a = x; else b = x;
      v = w; fv = fw; w = x; fw = fx; x = u; fx = fu;
    } else {
      if (u < x) a = u; else b = u;
      if (fu <= fw || w === x) { v = w; fv = fw; w = u; fw = fu; }
      else if (fu <= fv || v === x || v === w) { v = u; fv = fu; }
    }
  }
  return { x, fx };
}

/** Nelder–Mead simplex minimisation. */
export function nelderMead(f, x0, { maxIter = 4000, tol = 1e-10, step = 0.5 } = {}) {
  const n = x0.length;
  let simplex = [x0.slice()];
  for (let i = 0; i < n; i++) {
    const p = x0.slice();
    p[i] += p[i] !== 0 ? step * Math.max(Math.abs(p[i]), 0.1) : step;
    simplex.push(p);
  }
  let vals = simplex.map((p) => safe(f, p));
  let iter = 0;
  for (; iter < maxIter; iter++) {
    const order = vals.map((v, i) => i).sort((a, b) => vals[a] - vals[b]);
    simplex = order.map((i) => simplex[i]);
    vals = order.map((i) => vals[i]);
    if (Math.abs(vals[n] - vals[0]) <= tol * (Math.abs(vals[0]) + tol)) {
      let spread = 0;
      for (let i = 1; i <= n; i++) for (let j = 0; j < n; j++) spread = Math.max(spread, Math.abs(simplex[i][j] - simplex[0][j]));
      if (spread < 1e-7) break;
    }
    const c = new Array(n).fill(0);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) c[j] += simplex[i][j] / n;
    const xr = c.map((cj, j) => cj + (cj - simplex[n][j]));
    const fr = safe(f, xr);
    if (fr < vals[0]) {
      const xe = c.map((cj, j) => cj + 2 * (cj - simplex[n][j]));
      const fe = safe(f, xe);
      if (fe < fr) { simplex[n] = xe; vals[n] = fe; } else { simplex[n] = xr; vals[n] = fr; }
    } else if (fr < vals[n - 1]) {
      simplex[n] = xr; vals[n] = fr;
    } else {
      const outside = fr < vals[n];
      const xc = c.map((cj, j) => cj + (outside ? 0.5 : -0.5) * (outside ? xr[j] - cj : cj - simplex[n][j]));
      const fc = safe(f, xc);
      if (fc < Math.min(fr, vals[n])) { simplex[n] = xc; vals[n] = fc; }
      else {
        for (let i = 1; i <= n; i++) {
          simplex[i] = simplex[i].map((v, j) => simplex[0][j] + 0.5 * (v - simplex[0][j]));
          vals[i] = safe(f, simplex[i]);
        }
      }
    }
  }
  let best = 0;
  for (let i = 1; i <= n; i++) if (vals[i] < vals[best]) best = i;
  return { x: simplex[best], fx: vals[best], iterations: iter, converged: iter < maxIter };
}

function safe(f, x) {
  const v = f(x);
  return Number.isFinite(v) ? v : 1e300;
}

export function numGrad(f, x, fx) {
  const g = new Array(x.length);
  for (let i = 0; i < x.length; i++) {
    const h = 1e-5 * Math.max(1, Math.abs(x[i]));
    const xp = x.slice(); xp[i] += h;
    const xm = x.slice(); xm[i] -= h;
    const fp = f(xp), fm = f(xm);
    if (Number.isFinite(fp) && Number.isFinite(fm)) g[i] = (fp - fm) / (2 * h);
    else if (Number.isFinite(fp)) g[i] = (fp - fx) / h;
    else if (Number.isFinite(fm)) g[i] = (fx - fm) / h;
    else g[i] = 0;
  }
  return g;
}

/** BFGS with numerical (or supplied) gradient and backtracking line search. */
export function bfgs(f, x0, { maxIter = 500, gtol = 1e-6, grad = null } = {}) {
  const n = x0.length;
  const gradient = grad || ((x, fx) => numGrad(f, x, fx));
  let x = x0.slice();
  let fx = f(x);
  if (!Number.isFinite(fx)) return { x, fx, converged: false, iterations: 0 };
  let g = gradient(x, fx);
  let H = identity(n);
  let it = 0, converged = false;
  for (; it < maxIter; it++) {
    const gnorm = Math.max(...g.map(Math.abs));
    if (gnorm < gtol * Math.max(1, Math.abs(fx))) { converged = true; break; }
    let d = matVec(H, g).map((v) => -v);
    let slope = dot(g, d);
    if (!(slope < 0)) { H = identity(n); d = g.map((v) => -v); slope = dot(g, d); }
    let t = 1, xn, fn;
    // cap the step so parameters do not jump wildly
    const maxStep = Math.max(...d.map(Math.abs));
    if (maxStep > 5) t = 5 / maxStep;
    let ok = false;
    for (let ls = 0; ls < 60; ls++) {
      xn = x.map((v, i) => v + t * d[i]);
      fn = f(xn);
      if (Number.isFinite(fn) && fn <= fx + 1e-4 * t * slope) { ok = true; break; }
      t *= 0.5;
    }
    if (!ok) {
      if (H.some((row, i) => row.some((v, j) => v !== (i === j ? 1 : 0)))) { H = identity(n); continue; }
      converged = Math.max(...g.map(Math.abs)) < 1e-3 * Math.max(1, Math.abs(fx));
      break;
    }
    const gn = gradient(xn, fn);
    const s = xn.map((v, i) => v - x[i]);
    const y = gn.map((v, i) => v - g[i]);
    const sy = dot(s, y);
    if (sy > 1e-12) {
      const Hy = matVec(H, y);
      const yHy = dot(y, Hy);
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) {
          H[i][j] += ((sy + yHy) * s[i] * s[j]) / (sy * sy) - (Hy[i] * s[j] + s[i] * Hy[j]) / sy;
        }
      }
    }
    const rel = Math.abs(fx - fn) / Math.max(1, Math.abs(fx));
    x = xn; g = gn;
    const prev = fx;
    fx = fn;
    if (rel < 1e-13 && Math.abs(prev - fn) < 1e-10) { converged = true; it++; break; }
  }
  return { x, fx, converged, iterations: it, grad: g };
}

/** Numerical Hessian (central differences). */
export function numHessian(f, x) {
  const n = x.length;
  const H = Array.from({ length: n }, () => new Array(n).fill(0));
  const h = x.map((v) => 1e-4 * Math.max(1, Math.abs(v)));
  const f0 = f(x);
  for (let i = 0; i < n; i++) {
    for (let j = i; j < n; j++) {
      if (i === j) {
        const xp = x.slice(); xp[i] += h[i];
        const xm = x.slice(); xm[i] -= h[i];
        H[i][i] = (f(xp) - 2 * f0 + f(xm)) / (h[i] * h[i]);
      } else {
        const a = x.slice(); a[i] += h[i]; a[j] += h[j];
        const b = x.slice(); b[i] += h[i]; b[j] -= h[j];
        const c = x.slice(); c[i] -= h[i]; c[j] += h[j];
        const d = x.slice(); d[i] -= h[i]; d[j] -= h[j];
        H[i][j] = H[j][i] = (f(a) - f(b) - f(c) + f(d)) / (4 * h[i] * h[j]);
      }
    }
  }
  return H;
}

export function identity(n) {
  return Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
}
export function dot(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}
export function matVec(A, v) {
  return A.map((row) => dot(row, v));
}

/** Solve A x = b for symmetric positive definite A (Cholesky); returns null if not PD. */
export function cholSolve(A, b) {
  const L = cholesky(A);
  if (!L) return null;
  const n = b.length;
  const y = new Array(n);
  for (let i = 0; i < n; i++) {
    let s = b[i];
    for (let k = 0; k < i; k++) s -= L[i][k] * y[k];
    y[i] = s / L[i][i];
  }
  const x = new Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i];
    for (let k = i + 1; k < n; k++) s -= L[k][i] * x[k];
    x[i] = s / L[i][i];
  }
  return x;
}

export function cholesky(A) {
  const n = A.length;
  const L = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = A[i][j];
      for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
      if (i === j) {
        if (!(s > 1e-300)) return null;
        L[i][i] = Math.sqrt(s);
      } else L[i][j] = s / L[j][j];
    }
  }
  return L;
}

export function logDetChol(A) {
  const L = cholesky(A);
  if (!L) return NaN;
  let s = 0;
  for (let i = 0; i < L.length; i++) s += 2 * Math.log(L[i][i]);
  return s;
}

/** Inverse of a symmetric PD matrix via Cholesky; null if not PD. */
export function invSPD(A) {
  const n = A.length;
  const inv = [];
  for (let j = 0; j < n; j++) {
    const e = new Array(n).fill(0); e[j] = 1;
    const col = cholSolve(A, e);
    if (!col) return null;
    inv.push(col);
  }
  return inv; // symmetric, so columns == rows
}
