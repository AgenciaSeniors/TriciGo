import { describe, expect, it } from 'vitest';
import ts from 'typescript';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// QA round 8 (2026-11-22, docs/qa/bugs-rondas.md), checked on the source
// because the repo has no React Native renderer.

const REPO = join(__dirname, '..', '..', '..', '..');

function parse(rel: string): ts.SourceFile {
  const file = join(REPO, rel);
  return ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}

function walk(node: ts.Node, visit: (n: ts.Node) => void) {
  visit(node);
  node.forEachChild((c) => walk(c, visit));
}

type Tag = ts.JsxOpeningElement | ts.JsxSelfClosingElement;

/** Opening tags named `name` inside `root`. */
function tags(root: ts.Node, name: string): Tag[] {
  const out: Tag[] = [];
  walk(root, (n) => {
    if ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && n.tagName.getText() === name) out.push(n);
  });
  return out;
}

function attr(tag: Tag, name: string): string | undefined {
  const a = tag.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText() === name);
  return a?.getText();
}

/** The declaration of the function `name` (a `function` statement). */
function fn(sf: ts.SourceFile, name: string): ts.FunctionDeclaration {
  let found: ts.FunctionDeclaration | undefined;
  walk(sf, (n) => {
    if (ts.isFunctionDeclaration(n) && n.name?.getText() === name) found = n;
  });
  if (!found) throw new Error(`${name} not found`);
  return found;
}

const wallet = parse('apps/client/app/(tabs)/wallet.tsx');
const nativeWallet = fn(wallet, 'NativeWalletScreen');

describe('R8-04: the recharge sheet refuses an amount above the cap before paying', () => {
  it('"Pagar con tarjeta" is disabled while the amount has an issue', () => {
    const pay = tags(nativeWallet, 'Button').filter((b) => attr(b, 'title')?.includes('wallet.pay_with_card'));
    expect(pay).toHaveLength(1);
    expect(attr(pay[0]!, 'disabled')).toContain('rechargeAmountIssue(');
  });

  it('the preview says the maximum', () => {
    expect(nativeWallet.getText()).toContain("t('wallet.recharge_max_warning'");
  });
});

describe('R8-02: the wallet history scrolls with the whole screen', () => {
  const lists = tags(nativeWallet, 'FlatList');

  it('the balance card and the filters are the header of the history list', () => {
    expect(lists).toHaveLength(1);
    const header = attr(lists[0]!, 'ListHeaderComponent') ?? '';
    expect(header).toContain("t('wallet.balance_label'");
    expect(header).toContain('filterOptions.map');
    expect(header).toContain("t('wallet.history'");
  });

  it('nothing but the title row sits above the list', () => {
    const list = lists[0]!;
    const container = list.parent; // the self-closing list sits directly in the screen body
    expect(container && ts.isJsxElement(container)).toBe(true);
    const siblings = (container as ts.JsxElement).children.filter((c) => ts.isJsxElement(c) || ts.isJsxSelfClosingElement(c));
    expect(siblings).toHaveLength(2);
    expect(siblings[0]!.getText()).toContain("t('wallet.title'");
  });
});

describe('R8-07: the balance card glows have no straight edge', () => {
  it('the home card draws its glow as round rings, not a block', () => {
    const card = parse('packages/ui/src/BalanceHeroCard.tsx').getText();
    expect(card).not.toMatch(/height: '100%'/);
    expect(card).toMatch(/const GLOW_RINGS = \[(\s*\d+,){3,}/);
    expect(card).toContain('borderRadius: size / 2');
  });

  it('the wallet glow fills the card', () => {
    const glows = tags(nativeWallet, 'LinearGradient').filter((g) => attr(g, 'colors')?.includes('orangeGlow'));
    expect(glows).toHaveLength(1);
    expect(attr(glows[0]!, 'style')).toContain('StyleSheet.absoluteFillObject');
  });
});

describe('R8-03: the history filters show their options', () => {
  const filters = parse('packages/ui/src/HistoryFilters.tsx');

  it('no absolute menu lives inside a ScrollView, where it was clipped', () => {
    for (const scroll of tags(filters, 'ScrollView')) {
      const element = scroll.parent;
      walk(element, (n) => {
        if ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && /\babsolute\b/.test(attr(n, 'className') ?? '')) {
          throw new Error(`absolute element inside a ScrollView: ${n.getText().slice(0, 80)}`);
        }
      });
    }
    // DropdownChip is rendered inside the ScrollView: it must not draw its own menu.
    expect(fn(filters, 'DropdownChip').getText()).not.toMatch(/\babsolute\b/);
  });

  it('the open dropdown lists its options below the row', () => {
    const body = fn(filters, 'HistoryFilters').getText();
    expect(body).toContain('openDropdown &&');
    expect(body).toContain('flex-wrap');
  });
});

describe('R8-06: the default payment method opens a list', () => {
  const settings = parse('apps/client/app/profile/settings.tsx');

  it('tapping the row opens the sheet and saves nothing', () => {
    const rows = tags(settings, 'ProfileRow').filter((r) => attr(r, 'label')?.includes('profile.payment_method'));
    expect(rows).toHaveLength(1);
    const onPress = attr(rows[0]!, 'onPress') ?? '';
    expect(onPress).toContain('setPaymentSheetVisible(true)');
    expect(onPress).not.toMatch(/updateProfile|select|toggle/i);
  });

  it('the sheet lists the three methods as radios', () => {
    const radios = tags(settings, 'Pressable').filter((p) => attr(p, 'onPress')?.includes('selectPaymentMethod('));
    expect(radios).toHaveLength(1);
    expect(attr(radios[0]!, 'accessibilityRole')).toContain('"radio"');
    expect(settings.getText()).toContain("const PAYMENT_OPTIONS: PaymentMethod[] = ['cash', 'tricicoin', 'mixed'];");
  });
});

describe('R8-08: each chat passes the ride status to its quick replies', () => {
  const calls = (rel: string) => {
    const out: string[] = [];
    walk(parse(rel), (n) => {
      if (ts.isCallExpression(n) && n.expression.getText() === 'getQuickRepliesForRole') out.push(n.getText());
    });
    return out;
  };

  it.each([
    ['apps/client/app/chat/[rideId].tsx', "getQuickRepliesForRole('rider', rideStatus)"],
    ['apps/driver/app/chat/[rideId].tsx', "getQuickRepliesForRole('driver', rideStatus)"],
    ['apps/web/src/app/chat/[rideId]/page.tsx', "getQuickRepliesForRole('rider', rideStatus)"],
  ])('%s', (rel, expected) => {
    expect(calls(rel)).toEqual([expected]);
  });

  it('the web chat reads the status again while the ride is open', () => {
    const web = parse('apps/web/src/app/chat/[rideId]/page.tsx').getText();
    expect(web).toContain('setInterval(');
    // While searching too: the chat opens when a driver accepts (TG-131).
    expect(web).toContain("!(rideStatus === 'searching' || shouldRefreshRideChatStatus(rideStatus))");
    // Only the status column: getRideWithDriver also fetches the driver's phone.
    expect(web).toContain(".select('status')");
  });
});

describe('R8-09: the stop surcharge is in the ride currency', () => {
  // TG-102 R1-02: the app uses the shared rule for a ride's amounts (formatRideAmount), the same one
  // as the fare line above it, so the two add up on screen.
  it('apps/client/src/components/RideActiveView.tsx', () => {
    const code = parse('apps/client/src/components/RideActiveView.tsx').getText();
    expect(code).toMatch(/formatRideAmount\(activeRide, pendingStop\.extraFareCup\)/);
    expect(code).toMatch(/formatRideAmount\(activeRide, riderExpectedFareCup\(activeRide\)\)/);
    expect(code).not.toContain('según la ruta real');
  });
  it.each([
    ['apps/web/src/app/track/[id]/page.tsx', "ride?.payment_method === 'tricicoin'"],
  ])('%s', (rel, condition) => {
    const code = parse(rel).getText();
    expect(code).toContain(`${condition}\n`.trimEnd());
    expect(code).toMatch(/formatTRC\(pendingStop\.extraFareCup\)/);
    expect(code).not.toContain('según la ruta real');
  });
});
