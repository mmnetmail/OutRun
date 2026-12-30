// Novo caminho depois de um desvio. Pede-o logo à primeira suspeita e só o usa se o desvio se confirmar.
export class Rerouter {
  // plan(from, heading, to) devolve uma Promise com {route, …}
  constructor(plan) { this.plan = plan; this.reset(); }
  reset() { this.ready = null; this.busy = null; this.next = 0; this.tries = 0; this.last = -Infinity; this.failed = false; }
  // now em milissegundos. Devolve o caminho a usar já, ou null.
  step(race, to, now) {
    if (race.state !== 'racing' || race.paused || !(race.me.off || race.suspect)) {
      this.ready = null; if (!this.busy) this.failed = false;
      if (now - this.last > 20000) this.tries = 0;
      return null;
    }
    if (this.ready && race.me.off) {
      const r = this.ready; this.ready = null;
      if (this.fits(r.route, race)) { this.failed = false; return r; }
    }
    if (!this.ready && !this.busy && now >= this.next) {
      // Vários desvios seguidos: espera cada vez mais, para não sobrecarregar o serviço de rotas.
      this.next = now + Math.min(15000, 1500 * 2 ** this.tries++); this.last = now;
      const job = this.busy = {}, fix = race.lastFix;
      Promise.resolve().then(() => this.plan(fix.road || fix.p, race.go, to)).then(
        r => { if (this.busy === job) { this.busy = null; this.ready = r; this.failed = false; } },
        err => { if (this.busy === job) { this.busy = null; this.failed = true; } console.warn('desvio', err.message); });
    }
    return null;
  }
  // Entretanto o carro andou: o caminho ainda serve?
  fits(route, race) { const m = route.match(race.lastFix.p, 0, Math.min(route.length, 1500), race.go); return m.d <= 40 && !m.opposed; }
}
