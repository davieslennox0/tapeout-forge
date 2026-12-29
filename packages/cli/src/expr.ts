import type { Netlist, NandGate } from "@forgeout/core";

// Tiny boolean expression parser: variables are lowercase letters a,b,c,...
// (alphabetical order = input index 0,1,2,...). Operators: & (AND), | (OR),
// ^ (XOR), ! (NOT), parens. Precedence low->high: | , ^ , & , !/().

export function parseExprVars(expr: string): string[] {
  const vars = new Set<string>();
  for (const ch of expr) if (/[a-z]/.test(ch)) vars.add(ch);
  return Array.from(vars).sort();
}

function tokenize(expr: string): string[] {
  return expr.match(/[a-z]|[&|^!()]/g) ?? [];
}

class Parser {
  tokens: string[];
  pos = 0;
  env: Record<string, number>;
  constructor(tokens: string[], env: Record<string, number>) {
    this.tokens = tokens;
    this.env = env;
  }
  peek(): string | undefined {
    return this.tokens[this.pos];
  }
  next(): string {
    const t = this.tokens[this.pos];
    if (t === undefined) throw new Error("expr: unexpected end of input");
    this.pos++;
    return t;
  }
  parseOr(): number {
    let v = this.parseXor();
    while (this.peek() === "|") {
      this.next();
      v = v | this.parseXor();
    }
    return v;
  }
  parseXor(): number {
    let v = this.parseAnd();
    while (this.peek() === "^") {
      this.next();
      v = v ^ this.parseAnd();
    }
    return v;
  }
  parseAnd(): number {
    let v = this.parseNot();
    while (this.peek() === "&") {
      this.next();
      v = v & this.parseNot();
    }
    return v;
  }
  parseNot(): number {
    if (this.peek() === "!") {
      this.next();
      return this.parseNot() ? 0 : 1;
    }
    if (this.peek() === "(") {
      this.next();
      const v = this.parseOr();
      if (this.next() !== ")") throw new Error("expr: expected ')'");
      return v;
    }
    const t = this.next();
    if (!/^[a-z]$/.test(t)) throw new Error(`expr: expected variable, got '${t}'`);
    if (!(t in this.env)) throw new Error(`expr: unbound variable '${t}'`);
    return this.env[t];
  }
}

export function evalExpr(expr: string, env: Record<string, number>): number {
  const tokens = tokenize(expr);
  const p = new Parser(tokens, env);
  const v = p.parseOr();
  if (p.pos !== tokens.length) throw new Error(`expr: trailing input at token ${p.pos}`);
  return v ? 1 : 0;
}

/** Builds rows[x] = f(bits of x) for all x in 0..2^n-1, bit i of x = vars[i]. */
export function exprToRows(expr: string): { vars: string[]; rows: number[] } {
  const vars = parseExprVars(expr);
  const n = vars.length;
  const rows: number[] = [];
  for (let x = 0; x < 1 << n; x++) {
    const env: Record<string, number> = {};
    for (let i = 0; i < n; i++) env[vars[i]] = (x >> i) & 1;
    rows.push(evalExpr(expr, env));
  }
  return { vars, rows };
}

// --- NAND netlist built directly from an expression (same grammar as evalExpr). ---
type Ast =
  | { op: "var"; name: string }
  | { op: "not"; a: Ast }
  | { op: "and" | "or" | "xor"; a: Ast; b: Ast };

class AstParser {
  pos = 0;
  constructor(private tokens: string[]) {}
  private peek(): string | undefined {
    return this.tokens[this.pos];
  }
  private next(): string {
    const t = this.tokens[this.pos];
    if (t === undefined) throw new Error("expr: unexpected end of input");
    this.pos++;
    return t;
  }
  parseOr(): Ast {
    let v = this.parseXor();
    while (this.peek() === "|") {
      this.next();
      v = { op: "or", a: v, b: this.parseXor() };
    }
    return v;
  }
  parseXor(): Ast {
    let v = this.parseAnd();
    while (this.peek() === "^") {
      this.next();
      v = { op: "xor", a: v, b: this.parseAnd() };
    }
    return v;
  }
  parseAnd(): Ast {
    let v = this.parseNot();
    while (this.peek() === "&") {
      this.next();
      v = { op: "and", a: v, b: this.parseNot() };
    }
    return v;
  }
  parseNot(): Ast {
    if (this.peek() === "!") {
      this.next();
      return { op: "not", a: this.parseNot() };
    }
    if (this.peek() === "(") {
      this.next();
      const v = this.parseOr();
      if (this.next() !== ")") throw new Error("expr: expected ')'");
      return v;
    }
    const t = this.next();
    if (!/^[a-z]$/.test(t)) throw new Error(`expr: expected variable, got '${t}'`);
    return { op: "var", name: t };
  }
}

/**
 * Builds a single-output NAND-only netlist straight from the expression: AND is NAND followed by an
 * inverter, OR is NAND of two inverted operands, XOR is the 4-NAND form. Double inversions are removed
 * (NOT of a NOT returns the original signal), identical NAND gates are shared, and only gates that the
 * output needs are emitted, so the output is the last gate. Input i is the variable vars[i] from
 * parseExprVars (alphabetical), the same order exprToRows uses.
 */
export function exprToNandNetlist(expr: string): Netlist {
  const vars = parseExprVars(expr);
  const nIn = vars.length;
  const tokens = tokenize(expr);
  const parser = new AstParser(tokens);
  const ast = parser.parseOr();
  if (parser.pos !== tokens.length) throw new Error(`expr: trailing input at token ${parser.pos}`);

  type Node = { kind: "in"; index: number } | { kind: "nand"; a: number; b: number };
  const nodes: Node[] = [];
  const memo = new Map<string, number>();
  const invertsOf = new Map<number, number>(); // inverter node -> the node it inverts

  const inputNode = (index: number): number => {
    const key = `in${index}`;
    let id = memo.get(key);
    if (id === undefined) {
      nodes.push({ kind: "in", index });
      id = nodes.length - 1;
      memo.set(key, id);
    }
    return id;
  };
  const nand = (a: number, b: number): number => {
    const [x, y] = a <= b ? [a, b] : [b, a];
    const key = `${x},${y}`;
    let id = memo.get(key);
    if (id === undefined) {
      nodes.push({ kind: "nand", a: x, b: y });
      id = nodes.length - 1;
      memo.set(key, id);
    }
    return id;
  };
  const not = (x: number): number => {
    const inner = invertsOf.get(x);
    if (inner !== undefined) return inner; // double inversion
    const id = nand(x, x);
    invertsOf.set(id, x);
    return id;
  };

  const build = (e: Ast): number => {
    switch (e.op) {
      case "var":
        return inputNode(vars.indexOf(e.name));
      case "not":
        return not(build(e.a));
      case "and":
        return not(nand(build(e.a), build(e.b)));
      case "or":
        return nand(not(build(e.a)), not(build(e.b)));
      case "xor": {
        const a = build(e.a);
        const b = build(e.b);
        const t = nand(a, b);
        return nand(nand(a, t), nand(b, t));
      }
    }
  };

  let root = build(ast);
  if (nodes[root].kind === "in") {
    // the output is a bare input: append two NANDs so the output is a gate
    const n1 = nand(root, root);
    root = nand(n1, n1);
  }

  const signal = new Map<number, number>();
  const gates: NandGate[] = [];
  const emit = (id: number): number => {
    const known = signal.get(id);
    if (known !== undefined) return known;
    const node = nodes[id];
    let sig: number;
    if (node.kind === "in") {
      sig = 2 + node.index;
    } else {
      const a = emit(node.a);
      const b = emit(node.b);
      gates.push({ kind: "NAND", a, b });
      sig = 2 + nIn + gates.length - 1;
    }
    signal.set(id, sig);
    return sig;
  };
  emit(root);
  return { nIn, nOut: 1, gates };
}
