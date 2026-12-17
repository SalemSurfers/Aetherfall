// Loadout, inventory, health and shields.
//
// One class owns all of it so there is a single source of truth for what the
// HUD draws, what the weapon mount shows and what a shot costs.

import { WEAPONS, RARITY_BY_ID, AMMO, MATCH } from '../core/config.js';

export const SLOT_COUNT = 5;

export class Inventory {
  constructor() {
    this.slots = new Array(SLOT_COUNT).fill(null);
    this.active = 0;
    this.ammo = { light: 0, medium: 0, shells: 0, heavy: 0 };
    this.materials = 0;
    this.health = MATCH.maxHealth;
    this.shield = 0;
    this.maxHealth = MATCH.maxHealth;
    this.maxShield = MATCH.maxShield;
    this.heals = { bandage: 0, shield: 0 };
    this.version = 0;
    this.onChange = null;
  }

  get current() {
    return this.slots[this.active] ?? null;
  }

  get currentDef() {
    const slot = this.current;
    return slot ? WEAPONS[slot.weapon] : null;
  }

  /// Inserts a weapon, replacing the active slot if the inventory is full and
  /// that slot is weaker, otherwise filling the first empty slot.
  addWeapon(weaponId, rarityId, mag) {
    const def = WEAPONS[weaponId];
    const entry = { weapon: weaponId, rarity: rarityId, mag, kind: 'weapon' };

    const empty = this.slots.findIndex((s) => s === null);
    if (empty >= 0) {
      this.slots[empty] = entry;
      this.active = empty;
      this._refillAmmo(def);
      this._changed();
      return { slot: empty, replaced: null };
    }

    const replaced = this.slots[this.active];
    this.slots[this.active] = entry;
    this._refillAmmo(def);
    this._changed();
    return { slot: this.active, replaced };
  }

  _refillAmmo(def) {
    const type = def.ammo;
    this.ammo[type] = Math.min(999, this.ammo[type] + Math.round(def.mag * 1.5));
  }

  addAmmo(type, amount) {
    this.ammo[type] = Math.min(999, (this.ammo[type] ?? 0) + amount);
    this._changed();
  }

  addMaterials(amount) {
    this.materials += amount;
    this._changed();
  }

  addShield(amount) {
    const before = this.shield;
    this.shield = Math.min(this.maxShield, this.shield + amount);
    this._changed();
    return this.shield - before;
  }

  addHealth(amount) {
    const before = this.health;
    this.health = Math.min(this.maxHealth, this.health + amount);
    this._changed();
    return this.health - before;
  }

  /// Damage lands on the shield first, then health.
  applyDamage(amount) {
    let remaining = amount;
    let shieldLost = 0;
    let healthLost = 0;

    if (this.shield > 0) {
      shieldLost = Math.min(this.shield, remaining);
      this.shield -= shieldLost;
      remaining -= shieldLost;
    }
    if (remaining > 0) {
      healthLost = Math.min(this.health, remaining);
      this.health -= healthLost;
    }
    this._changed();
    return { shieldLost, healthLost, dead: this.health <= 0 };
  }

  /// The magazine actually runs out before the reserve does.
  consumeRound() {
    const slot = this.current;
    if (!slot || slot.mag <= 0) return false;
    slot.mag -= 1;
    this._changed();
    return true;
  }

  reload() {
    const slot = this.current;
    if (!slot) return false;
    const def = WEAPONS[slot.weapon];
    const need = def.mag - slot.mag;
    if (need <= 0) return false;
    const have = this.ammo[def.ammo];
    if (have <= 0) return false;
    const take = Math.min(need, have);
    slot.mag += take;
    this.ammo[def.ammo] -= take;
    this._changed();
    return true;
  }

  selectSlot(index) {
    if (index < 0 || index >= SLOT_COUNT) return false;
    if (this.slots[index] === null) return false;
    if (this.active === index) return false;
    this.active = index;
    this._changed();
    return true;
  }

  /// Cycles to the next non-empty slot, for Q and the inventory strip.
  cycle() {
    for (let i = 1; i <= SLOT_COUNT; i++) {
      const index = (this.active + i) % SLOT_COUNT;
      if (this.slots[index]) {
        this.active = index;
        this._changed();
        return true;
      }
    }
    return false;
  }

  /// Drops a slot's contents on the ground and reports what it was.
  dropSlot(index) {
    const entry = this.slots[index];
    if (!entry) return null;
    this.slots[index] = null;
    this._changed();
    return entry;
  }

  _changed() {
    this.version++;
    this.onChange?.();
  }

  get isDead() {
    return this.health <= 0;
  }

  get weaponLabel() {
    const def = this.currentDef;
    if (!def) return 'UNARMED';
    return def.short;
  }

  get rarityCss() {
    const slot = this.current;
    if (!slot) return '#9ba6b4';
    return RARITY_BY_ID[slot.rarity]?.css ?? '#9ba6b4';
  }
}

/// Total damage multiplier for a rarity.
export function damageFor(def, rarityId) {
  const rarity = RARITY_BY_ID[rarityId];
  return def.damage * (rarity?.mult ?? 1);
}

export function ammoName(type) {
  return AMMO[type]?.name ?? type;
}
