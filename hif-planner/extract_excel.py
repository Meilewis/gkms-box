#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
从 melon 支援卡表 (.xlsx) 与 gkms-box/web/public/data/support.json 提取全部支援卡
的 0~4 破期望属性计算表达式与路线预设，生成 cards_data.json，并对照 J 列满破公式做全量校验。
"""

import argparse
import ast
import json
import math
import os
import posixpath
import re
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

DEFAULT_XLSX = os.environ.get("GKMS_XLSX_PATH", "")
BASE_DIR = Path(__file__).resolve().parent
SUPPORT_JSON = BASE_DIR.parent / "web" / "public" / "data" / "support.json"
OUT_JSON = BASE_DIR / "cards_data.json"

MAX_ZIP_ENTRIES = 10000
MAX_TOTAL_UNCOMPRESSED_BYTES = 128 * 1024 * 1024
MAX_FORMULA_DEPTH = 64
MAX_FORMULA_STEPS = 50000
MAX_RANGE_CELLS = 5000
MAX_EVAL_AST_DEPTH = 128

NS_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
NS_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
NS_PKG = "http://schemas.openxmlformats.org/package/2006/relationships"

# 与 support.json 匹配时已知的细微命名差异别名映射
MANUAL_ALIASES = {
    "キュっと締めて": "2-0024",  # support.json 中为 キュッと締めて
}

# 原版飞书/Excel 表格 J 列作者手写的 14 处已知历史笔误（D 列实际提取公式已核实无误）
KNOWN_EXCEL_J_TYPOS = {
    "体当たりのラブコール:3:0:0",
    "体当たりのラブコール:3:1:0",
    "お疲れ様、千奈ちゃん。:3:0:1",
    "お疲れ様、千奈ちゃん。:3:1:1",
    "バズっちゃお！:3:0:0",
    "バズっちゃお！:3:0:1",
    "バズっちゃお！:3:1:0",
    "バズっちゃお！:3:1:1",
    "師弟の修行:1:0:0",
    "師弟の修行:1:0:1",
    "師弟の修行:2:0:0",
    "師弟の修行:2:0:1",
    "師弟の修行:3:0:0",
    "師弟の修行:3:0:1",
}

_SAFE_FUNCS = {
    "min": min,
    "max": max,
    "int": int,
    "abs": abs,
    "round": round,
    "floor": math.floor,
}


def safe_eval_expr(expr: str, env: dict):
    """基于 ast.parse(..., mode='eval') 的纯白名单算术/比较/布尔安全求值器，彻底禁用 eval()。"""
    tree = ast.parse(expr, mode="eval")

    def _eval(node, depth: int = 0):
        if depth > MAX_EVAL_AST_DEPTH:
            raise ValueError(f"表达式 AST 嵌套深度超限 (>{MAX_EVAL_AST_DEPTH})")

        if isinstance(node, ast.Expression):
            return _eval(node.body, depth + 1)

        if isinstance(node, ast.Constant):
            if isinstance(node.value, (int, float, str, bool)) or node.value is None:
                return node.value
            raise ValueError(f"不支持的常量类型: {type(node.value).__name__}")

        if isinstance(node, ast.Name):
            if node.id not in env:
                raise ValueError(f"未授权的变量名: {node.id}")
            return env[node.id]

        if isinstance(node, ast.Subscript):
            container = _eval(node.value, depth + 1)
            if not isinstance(container, dict):
                raise ValueError("仅允许对白名单字典执行下标读取")
            key = _eval(node.slice, depth + 1)
            if not isinstance(key, (str, int)):
                raise ValueError(f"不支持的下标键类型: {type(key).__name__}")
            return container[key]

        if isinstance(node, ast.UnaryOp):
            operand = _eval(node.operand, depth + 1)
            if isinstance(node.op, ast.UAdd):
                return +operand
            if isinstance(node.op, ast.USub):
                return -operand
            if isinstance(node.op, ast.Not):
                return not operand
            raise ValueError(f"不支持的一元运算符: {type(node.op).__name__}")

        if isinstance(node, ast.BinOp):
            left = _eval(node.left, depth + 1)
            right = _eval(node.right, depth + 1)
            if isinstance(node.op, ast.Add):
                return left + right
            if isinstance(node.op, ast.Sub):
                return left - right
            if isinstance(node.op, ast.Mult):
                return left * right
            if isinstance(node.op, ast.Div):
                return left / right
            if isinstance(node.op, ast.FloorDiv):
                return left // right
            if isinstance(node.op, ast.Mod):
                return left % right
            raise ValueError(f"不支持的二元运算符: {type(node.op).__name__}")

        if isinstance(node, ast.BoolOp):
            if isinstance(node.op, ast.And):
                val = True
                for v in node.values:
                    val = _eval(v, depth + 1)
                    if not val:
                        return val
                return val
            if isinstance(node.op, ast.Or):
                val = False
                for v in node.values:
                    val = _eval(v, depth + 1)
                    if val:
                        return val
                return val
            raise ValueError(f"不支持的布尔运算符: {type(node.op).__name__}")

        if isinstance(node, ast.Compare):
            left = _eval(node.left, depth + 1)
            for op, comp in zip(node.ops, node.comparators):
                right = _eval(comp, depth + 1)
                if isinstance(op, ast.Eq):
                    ok = left == right
                elif isinstance(op, ast.NotEq):
                    ok = left != right
                elif isinstance(op, ast.Lt):
                    ok = left < right
                elif isinstance(op, ast.LtE):
                    ok = left <= right
                elif isinstance(op, ast.Gt):
                    ok = left > right
                elif isinstance(op, ast.GtE):
                    ok = left >= right
                else:
                    raise ValueError(f"不支持的比较运算符: {type(op).__name__}")
                if not ok:
                    return False
                left = right
            return True

        if isinstance(node, ast.IfExp):
            cond = _eval(node.test, depth + 1)
            return _eval(node.body, depth + 1) if cond else _eval(node.orelse, depth + 1)

        if isinstance(node, ast.Call):
            if node.keywords:
                raise ValueError("安全求值器不支持关键字参数调用")
            fn = None
            if isinstance(node.func, ast.Name) and node.func.id in _SAFE_FUNCS:
                fn = _SAFE_FUNCS[node.func.id]
            elif (
                isinstance(node.func, ast.Attribute)
                and isinstance(node.func.value, ast.Name)
                and node.func.value.id == "math"
                and node.func.attr == "floor"
            ):
                fn = math.floor
            if fn is None:
                raise ValueError(f"未授权的函数调用: {ast.dump(node.func)}")
            args = [_eval(arg, depth + 1) for arg in node.args]
            return fn(*args)

        raise ValueError(f"不允许的 AST 节点类型: {type(node).__name__}")

    return _eval(tree)


def col_to_idx(col: str) -> int:
    n = 0
    for ch in col:
        n = n * 26 + (ord(ch) - 64)
    return n


def idx_to_col(idx: int) -> str:
    res = []
    while idx > 0:
        idx, rem = divmod(idx - 1, 26)
        res.append(chr(65 + rem))
    return "".join(reversed(res))


def parse_cell_ref(ref: str):
    m = re.match(r"^\$?([A-Z]+)\$?(\d+)$", ref.strip())
    if not m:
        return None
    return m.group(1), int(m.group(2))


def norm_name(s: str) -> str:
    return re.sub(r"[\s　・･!！?？♪♡♥〜～\-—「」『』()（）\[\]【】]", "", s).lower()


def shift_shared_formula(base_formula: str, row_delta: int, col_delta: int) -> str:
    if not base_formula or (row_delta == 0 and col_delta == 0):
        return base_formula
    parts = []
    i = 0
    length = len(base_formula)
    while i < length:
        ch = base_formula[i]
        if ch == '"':
            j = i + 1
            while j < length and base_formula[j] != '"':
                j += 1
            parts.append(base_formula[i : j + 1])
            i = j + 1
            continue
        if ch == "'":
            j = i + 1
            while j < length and base_formula[j] != "'":
                j += 1
            parts.append(base_formula[i : j + 1])
            i = j + 1
            continue
        m = re.match(r"^(\$?)([A-Z]{1,3})(\$?)(\d+)(?!\()", base_formula[i:])
        if m and (i == 0 or not re.match(r"[A-Za-z0-9_]", base_formula[i - 1])):
            col_abs, col_str, row_abs, row_str = m.group(1), m.group(2), m.group(3), m.group(4)
            new_col = col_str if col_abs else idx_to_col(max(1, col_to_idx(col_str) + col_delta))
            new_row = int(row_str) if row_abs else max(1, int(row_str) + row_delta)
            parts.append(f"{col_abs}{new_col}{row_abs}{new_row}")
            i += len(m.group(0))
            continue
        parts.append(ch)
        i += 1
    return "".join(parts)


def _normalize_zip_sheet_target(raw_target: str) -> str:
    raw = str(raw_target or "").replace("\\", "/").strip()
    if not raw:
        raise ValueError("无效的 XLSX 工作表目标路径: 空路径")
    joined = raw.lstrip("/") if raw.startswith("/") else f"xl/{raw}"
    normalized = posixpath.normpath(joined).lstrip("/")
    if not normalized or normalized == ".." or normalized.startswith("../") or not normalized.startswith("xl/"):
        raise ValueError(f"非法 XLSX 工作表路径（疑似路径穿越）: {raw_target}")
    return normalized


class WorkbookReader:
    def __init__(self, xlsx_path: str):
        self.sheets = {}
        self._total_uncompressed = 0
        with zipfile.ZipFile(xlsx_path, "r") as z:
            infos = z.infolist()
            if len(infos) > MAX_ZIP_ENTRIES:
                raise ValueError(f"XLSX ZIP 条目数超限 ({len(infos)} > {MAX_ZIP_ENTRIES})")
            name_set = {info.filename for info in infos}

            def read_member(member_name: str) -> bytes:
                info = z.getinfo(member_name)
                if info.file_size > MAX_TOTAL_UNCOMPRESSED_BYTES - self._total_uncompressed:
                    raise ValueError(
                        f"XLSX 累计解压体积超过上限 ({MAX_TOTAL_UNCOMPRESSED_BYTES} bytes): {member_name}"
                    )
                chunks = []
                with z.open(info, "r") as fp:
                    while True:
                        chunk = fp.read(65536)
                        if not chunk:
                            break
                        self._total_uncompressed += len(chunk)
                        if self._total_uncompressed > MAX_TOTAL_UNCOMPRESSED_BYTES:
                            raise ValueError(
                                f"XLSX 累计解压体积超过上限 ({MAX_TOTAL_UNCOMPRESSED_BYTES} bytes): {member_name}"
                            )
                        chunks.append(chunk)
                return b"".join(chunks)

            shared = []
            if "xl/sharedStrings.xml" in name_set:
                root = ET.fromstring(read_member("xl/sharedStrings.xml"))
                for si in root.findall(f"{{{NS_MAIN}}}si"):
                    shared.append("".join(t.text or "" for t in si.iter(f"{{{NS_MAIN}}}t")))
            wb = ET.fromstring(read_member("xl/workbook.xml"))
            rels = ET.fromstring(read_member("xl/_rels/workbook.xml.rels"))
            r2t = {r.attrib["Id"]: r.attrib["Target"] for r in rels.findall(f"{{{NS_PKG}}}Relationship")}
            for sh in wb.findall(f".//{{{NS_MAIN}}}sheet"):
                name = sh.attrib["name"]
                target = _normalize_zip_sheet_target(r2t[sh.attrib[f"{{{NS_REL}}}id"]])
                root = ET.fromstring(read_member(target))
                rows = {}
                shared_formulas = {}
                for c in root.iter(f"{{{NS_MAIN}}}c"):
                    ref = c.attrib.get("r", "")
                    m = re.match(r"([A-Z]+)(\d+)", ref)
                    if not m:
                        continue
                    col, ri = m.group(1), int(m.group(2))
                    t = c.attrib.get("t", "")
                    f_el = c.find(f"{{{NS_MAIN}}}f")
                    v_el = c.find(f"{{{NS_MAIN}}}v")
                    is_el = c.find(f"{{{NS_MAIN}}}is")
                    val = None
                    if t == "s" and v_el is not None and v_el.text is not None:
                        idx = int(v_el.text)
                        val = shared[idx] if idx < len(shared) else v_el.text
                    elif t == "inlineStr" and is_el is not None:
                        val = "".join(x.text or "" for x in is_el.iter(f"{{{NS_MAIN}}}t"))
                    elif v_el is not None and v_el.text is not None:
                        raw = v_el.text
                        if t in ("", "n"):
                            try:
                                fv = float(raw)
                                val = int(fv) if fv.is_integer() else fv
                            except ValueError:
                                val = raw
                        else:
                            val = raw
                    ft = None
                    if f_el is not None:
                        raw_f = f_el.text or ""
                        if f_el.attrib.get("t") == "shared" and "si" in f_el.attrib:
                            si_key = str(f_el.attrib["si"])
                            if raw_f:
                                shared_formulas[si_key] = (col_to_idx(col), ri, raw_f)
                                ft = raw_f
                            elif si_key in shared_formulas:
                                base_ci, base_ri, base_f = shared_formulas[si_key]
                                ft = shift_shared_formula(base_f, ri - base_ri, col_to_idx(col) - base_ci)
                        elif raw_f:
                            ft = raw_f
                    rows.setdefault(ri, {})[col] = (val, ft)
                self.sheets[name] = rows

    def get(self, sheet: str, col: str, row: int):
        return self.sheets.get(sheet, {}).get(row, {}).get(col, (None, None))


# --- 轻量 Excel 公式词法与递归下降解析器 ---
TOKEN_RE = re.compile(
    r"""
    (?P<SPACE>\s+)
    |(?P<STRING>"[^"]*")
    |(?P<SHEET_RANGE>(?:'[^']+'|[A-Za-z0-9_\u4e00-\u9fff]+)!\$?[A-Z]+\$?\d+:\$?[A-Z]+\$?\d+)
    |(?P<RANGE>\$?[A-Z]+\$?\d+:\$?[A-Z]+\$?\d+)
    |(?P<SHEET_CELL>(?:'[^']+'|[A-Za-z0-9_\u4e00-\u9fff]+)!\$?[A-Z]+\$?\d+)
    |(?P<CELL>\$?[A-Z]+\$?\d+)
    |(?P<FUNC>[A-Za-z_][A-Za-z0-9_]*\s*(?=\())
    |(?P<NUMBER>\d+(?:\.\d+)?)
    |(?P<OP><=|>=|<>|[+\-*/=<>(),])
    """,
    re.VERBOSE,
)


def tokenize(expr: str):
    tokens = []
    pos = 0
    while pos < len(expr):
        m = TOKEN_RE.match(expr, pos)
        if not m:
            raise ValueError(f"无法词法解析公式位置 {pos}: {expr[pos:pos+30]} in {expr}")
        pos = m.end()
        kind = m.lastgroup
        if kind == "SPACE":
            continue
        tokens.append((kind, m.group(0).strip()))
    return tokens


class ASTParser:
    def __init__(self, tokens):
        self.tokens = tokens
        self.i = 0

    def peek(self):
        return self.tokens[self.i] if self.i < len(self.tokens) else None

    def consume(self, expected=None):
        tok = self.peek()
        if expected and (not tok or tok[1] != expected):
            raise ValueError(f"期望 {expected}，实际 {tok}")
        self.i += 1
        return tok

    def parse(self):
        node = self.parse_cmp()
        if self.i != len(self.tokens):
            raise ValueError(f"未消费完 token: {self.tokens[self.i:]}")
        return node

    def parse_cmp(self):
        left = self.parse_add()
        while self.peek() and self.peek()[0] == "OP" and self.peek()[1] in ("=", "<>", "<=", ">=", "<", ">"):
            op = self.consume()[1]
            right = self.parse_add()
            left = ("cmp", op, left, right)
        return left

    def parse_add(self):
        left = self.parse_mul()
        while self.peek() and self.peek()[0] == "OP" and self.peek()[1] in ("+", "-"):
            op = self.consume()[1]
            right = self.parse_mul()
            left = ("bin", op, left, right)
        return left

    def parse_mul(self):
        left = self.parse_unary()
        while self.peek() and self.peek()[0] == "OP" and self.peek()[1] in ("*", "/"):
            op = self.consume()[1]
            right = self.parse_unary()
            left = ("bin", op, left, right)
        return left

    def parse_unary(self):
        if self.peek() and self.peek()[0] == "OP" and self.peek()[1] in ("+", "-"):
            op = self.consume()[1]
            return ("unary", op, self.parse_unary())
        return self.parse_primary()

    def parse_primary(self):
        tok = self.peek()
        if not tok:
            raise ValueError("公式意外结束")
        kind, val = tok
        if kind == "OP" and val == "(":
            self.consume("(")
            node = self.parse_cmp()
            self.consume(")")
            return node
        if kind == "FUNC":
            fn = self.consume()[1].upper()
            self.consume("(")
            args = []
            if not (self.peek() and self.peek()[1] == ")"):
                args.append(self.parse_cmp())
                while self.peek() and self.peek()[1] == ",":
                    self.consume(",")
                    args.append(self.parse_cmp())
            self.consume(")")
            return ("call", fn, args)
        self.consume()
        if kind == "NUMBER":
            num = float(val) if "." in val else int(val)
            return ("const", num)
        if kind == "STRING":
            return ("const", val[1:-1])
        if kind in ("SHEET_CELL", "CELL", "SHEET_RANGE", "RANGE"):
            return (kind.lower(), val)
        raise ValueError(f"未知 primary token: {tok}")


def split_sheet_ref(raw: str, current_sheet: str):
    if "!" in raw:
        sh, ref = raw.split("!", 1)
        sh = sh.strip("'")
    else:
        sh, ref = current_sheet, raw
    return sh, ref.replace("$", "")


def expand_range(sheet: str, rng: str):
    start, end = rng.split(":")
    p1 = parse_cell_ref(start)
    p2 = parse_cell_ref(end)
    if not p1 or not p2:
        raise ValueError(f"无效区域引用: {rng}")
    c1, r1 = p1
    c2, r2 = p2
    ci1, ci2 = col_to_idx(c1), col_to_idx(c2)
    if r2 < r1 or ci2 < ci1:
        raise ValueError(f"区域范围逆序: {rng}")
    total = (r2 - r1 + 1) * (ci2 - ci1 + 1)
    if total > MAX_RANGE_CELLS:
        raise ValueError(f"公式区域单元格数量超限 ({total} > {MAX_RANGE_CELLS}): {rng}")
    cells = []
    for r in range(r1, r2 + 1):
        for ci in range(ci1, ci2 + 1):
            cells.append((sheet, idx_to_col(ci), r))
    return cells


class Val:
    """既可能是已求得的静态常数，也可能是依赖路线变量的 Python 表达式字符串。"""

    def __init__(self, expr: str, is_const: bool = False, const=None):
        self.expr = expr
        self.is_const = is_const
        self.const = const

    @staticmethod
    def from_const(v):
        if isinstance(v, str):
            return Val(repr(v), True, v)
        if isinstance(v, bool):
            return Val("True" if v else "False", True, v)
        if v is None:
            return Val("0", True, 0)
        return Val(str(v), True, v)


class FormulaExpander:
    def __init__(self, wb: WorkbookReader, item_on=None):
        self.wb = wb
        self.item_on = item_on
        self._visiting = set()
        self._cache = {}
        self._steps = 0

    def expand_cell(
        self,
        sheet: str,
        col: str,
        row: int,
        lb: int,
        lb_cell_target: tuple,
        cur_row_num: int = 2,
        depth: int = 0,
    ) -> Val:
        if depth > MAX_FORMULA_DEPTH:
            raise ValueError(f"表格公式展开递归深度超过上限 ({MAX_FORMULA_DEPTH}): {sheet}!{col}{row}")
        self._steps += 1
        if self._steps > MAX_FORMULA_STEPS:
            raise ValueError(f"表格公式展开步数超限 (>{MAX_FORMULA_STEPS}): {sheet}!{col}{row}")

        if lb_cell_target and (sheet, col, row) == lb_cell_target:
            return Val.from_const(lb)
        if sheet == "路线":
            ref = f"{col}{row}"
            if ref == "C6":
                return Val("('计算' if calc_seika else '不计算')")
            if ref == "B4":
                if self.item_on is not None:
                    return Val.from_const("计算" if self.item_on else "不计算")
                return Val("('计算' if calc_item else '不计算')")
            # 路线中的动作次数与基础值均作为运行时变量 R['Bxx']
            return Val(f"R[{repr(ref)}]")

        cache_key = (sheet, col, row, lb, lb_cell_target, cur_row_num)
        if cache_key in self._cache:
            return self._cache[cache_key]

        val, formula = self.wb.get(sheet, col, row)
        if formula:
            visit_key = (sheet, col, row, lb)
            if visit_key in self._visiting:
                raise ValueError(f"表格公式存在循环引用: {sheet}!{col}{row}")
            self._visiting.add(visit_key)
            try:
                tokens = tokenize(formula)
                node = ASTParser(tokens).parse()
                res = self.eval_ast(node, sheet, lb, lb_cell_target, cur_row_num, depth + 1)
                self._cache[cache_key] = res
                return res
            finally:
                self._visiting.discard(visit_key)
        res = Val.from_const(0) if val is None else Val.from_const(val)
        self._cache[cache_key] = res
        return res

    def eval_ast(self, node, sheet: str, lb: int, lb_cell_target, cur_row_num: int, depth: int = 0) -> Val:
        if depth > MAX_FORMULA_DEPTH:
            raise ValueError(f"表格公式 AST 递归深度超过上限 ({MAX_FORMULA_DEPTH})")
        self._steps += 1
        if self._steps > MAX_FORMULA_STEPS:
            raise ValueError(f"表格公式展开步数超限 (>{MAX_FORMULA_STEPS})")

        kind = node[0]
        if kind == "const":
            return Val.from_const(node[1])
        if kind in ("sheet_cell", "cell"):
            sh, ref = split_sheet_ref(node[1], sheet)
            parsed_ref = parse_cell_ref(ref)
            if not parsed_ref:
                raise ValueError(f"无效单元格引用: {node[1]}")
            c, r = parsed_ref
            return self.expand_cell(sh, c, r, lb, lb_cell_target, cur_row_num, depth + 1)
        if kind == "unary":
            op, inner = node[1], self.eval_ast(node[2], sheet, lb, lb_cell_target, cur_row_num, depth + 1)
            if inner.is_const:
                return Val.from_const(-inner.const if op == "-" else +inner.const)
            return Val(f"({op}{inner.expr})")
        if kind == "bin":
            op = node[1]
            a = self.eval_ast(node[2], sheet, lb, lb_cell_target, cur_row_num, depth + 1)
            b = self.eval_ast(node[3], sheet, lb, lb_cell_target, cur_row_num, depth + 1)
            if a.is_const and b.is_const:
                av = 0 if a.const is None else a.const
                bv = 0 if b.const is None else b.const
                if op == "+":
                    res = av + bv
                elif op == "-":
                    res = av - bv
                elif op == "*":
                    res = av * bv
                elif op == "/":
                    res = av / bv
                if isinstance(res, float) and res.is_integer():
                    res = int(res)
                return Val.from_const(res)
            # 简化乘 0 / 加 0
            if op == "*" and ((a.is_const and a.const == 0) or (b.is_const and b.const == 0)):
                return Val.from_const(0)
            if op == "+" and a.is_const and a.const == 0:
                return b
            if op == "+" and b.is_const and b.const == 0:
                return a
            if op == "-" and b.is_const and b.const == 0:
                return a
            return Val(f"({a.expr} {op} {b.expr})")
        if kind == "cmp":
            op, l_ast, r_ast = node[1], node[2], node[3]
            a = self.eval_ast(l_ast, sheet, lb, lb_cell_target, cur_row_num, depth + 1)
            b = self.eval_ast(r_ast, sheet, lb, lb_cell_target, cur_row_num, depth + 1)
            py_op = {"=": "==", "<>": "!="}.get(op, op)
            if a.is_const and b.is_const:
                av, bv = a.const, b.const
                if py_op == "==":
                    res = av == bv
                elif py_op == "!=":
                    res = av != bv
                elif py_op == "<=":
                    res = av <= bv
                elif py_op == ">=":
                    res = av >= bv
                elif py_op == "<":
                    res = av < bv
                elif py_op == ">":
                    res = av > bv
                return Val.from_const(bool(res))
            return Val(f"({a.expr} {py_op} {b.expr})")
        if kind == "call":
            fn, args = node[1], node[2]
            if fn == "ROW":
                return Val.from_const(cur_row_num)
            if fn == "INT":
                v = self.eval_ast(args[0], sheet, lb, lb_cell_target, cur_row_num, depth + 1)
                if v.is_const:
                    return Val.from_const(math.floor(v.const + 1e-9))
                return Val(f"math.floor(({v.expr}) + 1e-9)")
            if fn == "AND":
                vals = [self.eval_ast(x, sheet, lb, lb_cell_target, cur_row_num, depth + 1) for x in args]
                if all(x.is_const for x in vals):
                    return Val.from_const(all(bool(x.const) for x in vals))
                return Val("(" + " and ".join(x.expr for x in vals) + ")")
            if fn == "OR":
                vals = [self.eval_ast(x, sheet, lb, lb_cell_target, cur_row_num, depth + 1) for x in args]
                if all(x.is_const for x in vals):
                    return Val.from_const(any(bool(x.const) for x in vals))
                return Val("(" + " or ".join(x.expr for x in vals) + ")")
            if fn == "IF":
                cond = self.eval_ast(args[0], sheet, lb, lb_cell_target, cur_row_num, depth + 1)
                if cond.is_const:
                    branch = args[1] if cond.const else (args[2] if len(args) > 2 else ("const", 0))
                    return self.eval_ast(branch, sheet, lb, lb_cell_target, cur_row_num, depth + 1)
                t_val = self.eval_ast(args[1], sheet, lb, lb_cell_target, cur_row_num, depth + 1)
                f_val = (
                    self.eval_ast(args[2], sheet, lb, lb_cell_target, cur_row_num, depth + 1)
                    if len(args) > 2
                    else Val.from_const(0)
                )
                return Val(f"({t_val.expr} if {cond.expr} else {f_val.expr})")
            if fn == "CHOOSE":
                idx_v = self.eval_ast(args[0], sheet, lb, lb_cell_target, cur_row_num, depth + 1)
                if not idx_v.is_const:
                    raise ValueError(f"CHOOSE 索引不是常数: {idx_v.expr}")
                pos = int(idx_v.const)
                if pos < 1 or pos >= len(args):
                    raise ValueError(f"CHOOSE 索引越界: {pos} (可用 1..{len(args) - 1})")
                return self.eval_ast(args[pos], sheet, lb, lb_cell_target, cur_row_num, depth + 1)
            if fn == "INDEX":
                rng_node = args[0]
                if rng_node[0] not in ("sheet_range", "range"):
                    raise ValueError(f"INDEX 首参非区域: {rng_node}")
                sh, rng = split_sheet_ref(rng_node[1], sheet)
                cells = expand_range(sh, rng)
                idx_v = self.eval_ast(args[1], sheet, lb, lb_cell_target, cur_row_num, depth + 1)
                if not idx_v.is_const:
                    raise ValueError(f"INDEX 索引不是常数: {idx_v.expr}")
                pos = int(idx_v.const) - 1
                if pos < 0 or pos >= len(cells):
                    raise ValueError(f"INDEX 索引越界: {pos + 1} (区域共 {len(cells)} 格)")
                target_sh, tc, tr = cells[pos]
                return self.expand_cell(target_sh, tc, tr, lb, lb_cell_target, cur_row_num, depth + 1)
            raise ValueError(f"不支持的 Excel 函数: {fn}")
        raise ValueError(f"未知 AST 节点: {node}")


def strip_row_tiebreak(formula: str):
    """剥离比较表公式中的 -ROW()*0.00001 去重微调项（可能在末尾或 IF 分支内）。"""
    return re.sub(r"-\s*ROW\([^)]*\)\s*\*\s*0\.0+\d+", "", formula.strip())


def extract_lb_cell_from_cmp_formula(wb: WorkbookReader, formula: str):
    """顺着比较表 D 列引用链，递归在 持有情况 公式中查找 IF(<cell>=-1, ...) 定位本卡破数单元格。"""
    queue = re.findall(r"'持有情况'!\$?([A-Z]+\$?\d+)", formula)
    visited = set()
    while queue:
        ref = queue.pop(0).replace("$", "")
        if ref in visited:
            continue
        visited.add(ref)
        c, r = parse_cell_ref(ref)
        _, f = wb.get("持有情况", c, r)
        if not f:
            continue
        m = re.search(r"IF\(\s*\$?([A-Z]+\$?\d+)\s*=\s*-1\s*,", f)
        if m:
            tc, tr = parse_cell_ref(m.group(1))
            return ("持有情况", tc, tr)
        # 继续沿着同表单元格引用往下找（过滤掉跨表引用）
        stripped = re.sub(r"'[^']+'!\$?[A-Z]+\$?\d+(?::\$?[A-Z]+\$?\d+)?", "", f)
        for next_ref in re.findall(r"\$?([A-Z]+\$?\d+)", stripped):
            if next_ref.replace("$", "") not in visited:
                queue.append(next_ref)
    return None


def eval_route_defaults(wb: WorkbookReader):
    """读取 路线 表中 HIF 预设参数（用于和 J 列满破公式做精确自检）。"""
    # 直接按 路线 表第 11~50 行 B 列数值/公式求出一份基准 R dict
    d = {}
    for r in range(11, 51):
        val, f = wb.get("路线", "B", r)
        if val is not None:
            d[f"B{r}"] = val
    # 动态求值 B11..B21（同步 hif-xlsx-importer.js 的三属 SP 默认路线公式）
    d11 = wb.get("路线", "D", 11)[0] or 90
    d12 = wb.get("路线", "D", 12)[0] or 10
    d13 = wb.get("路线", "D", 13)[0] or 0
    sp_seq = [wb.get("路线", "D", r)[0] for r in range(16, 24)]
    sp_vals_1 = [60, 80, 80, 100, 100, 120, 120, 140]
    sp_vals_2 = [20, 50, 20, 60, 20, 70, 20, 80]
    sec_slot = (0, 2, 1, 2)  # 1->2, 2->1, 3->2

    def calc_slot_total(pct, slot_id):
        s = 200 + math.floor(80 * pct / 100) + math.floor(200 * pct / 100) + math.floor(220 * pct / 100)
        for i, raw_pick in enumerate(sp_seq):
            picked = int(raw_pick) if raw_pick in (1, 2, 3) else 0
            if picked == slot_id:
                s += sp_vals_1[i]
            elif sec_slot[picked] == slot_id:
                s += sp_vals_2[i]
        return s

    d["B11"] = calc_slot_total(d11, 1)
    d["B12"] = calc_slot_total(d12, 2)
    d["B13"] = calc_slot_total(d13, 3)
    d["B14"] = sum(1 for x in sp_seq if x == 1)
    d["B15"] = d["B14"]
    d["B17"] = sum(1 for x in sp_seq if x == 2)
    d["B18"] = d["B17"]
    d["B20"] = sum(1 for x in sp_seq if x == 3)
    d["B21"] = d["B20"]
    # 其余若为 None 置 0
    for r in range(11, 51):
        d.setdefault(f"B{r}", 0)
    return d


def main():
    parser = argparse.ArgumentParser(description="从支援卡 Excel 提取 cards_data.json")
    parser.add_argument(
        "--xlsx",
        default=None,
        help="Excel 文件路径（未传时读取环境变量 GKMS_XLSX_PATH）",
    )
    args = parser.parse_args()
    xlsx_path = (args.xlsx or os.environ.get("GKMS_XLSX_PATH", "") or DEFAULT_XLSX).strip()
    if not xlsx_path:
        parser.error("请通过 --xlsx 参数或环境变量 GKMS_XLSX_PATH 指定支援卡 Excel (.xlsx) 文件路径")
    if not Path(xlsx_path).is_file():
        parser.error(f"指定的 Excel 文件不存在: {xlsx_path}")

    wb = WorkbookReader(xlsx_path)
    required_sheets = ("第一属性比较", "第二属性比较", "第三属性比较", "持有情况", "路线")
    for req_sh in required_sheets:
        if req_sh not in wb.sheets:
            raise ValueError(f"XLSX 缺少必需工作表「{req_sh}」")

    sup_raw = json.loads(SUPPORT_JSON.read_text(encoding="utf-8"))
    sup_list = sup_raw["items"] if isinstance(sup_raw, dict) and "items" in sup_raw else sup_raw
    sup_by_key = {x["key"]: x for x in sup_list}
    sup_exact = {x["name"].strip(): x for x in sup_list}
    sup_norm = {norm_name(x["name"]): x for x in sup_list}

    c1 = wb.sheets["第一属性比较"]
    c2 = wb.sheets["第二属性比较"]
    c3 = wb.sheets["第三属性比较"]

    # 建立 name -> row 映射以对齐二、三属性比较表
    c2_by_name = {
        c2[r]["A"][0].strip(): r
        for r in c2
        if r > 1 and isinstance(c2[r].get("A", (None, None))[0], str) and c2[r]["A"][0].strip()
    }
    c3_by_name = {
        c3[r]["A"][0].strip(): r
        for r in c3
        if r > 1 and isinstance(c3[r].get("A", (None, None))[0], str) and c3[r]["A"][0].strip()
    }

    cards = []
    seen_card_keys = set()
    unmatched_names = []
    unexpected_self_check_failures = []
    match_ok = 0
    self_check_pass = 0
    self_check_total = 0
    known_self_check_typos = 0
    r_test = eval_route_defaults(wb)

    for r in sorted(c1.keys()):
        if r == 1:
            continue
        raw_name = c1[r].get("A", (None, None))[0]
        d1_val, d1_f = c1[r].get("D", (None, None))
        j1_val, j1_f = c1[r].get("J", (None, None))
        if not isinstance(raw_name, str) or not raw_name.strip() or (not d1_f and not j1_f):
            continue
        raw_name = raw_name.strip()
        m_alias = re.match(r"^(.*?)[（(]([^（）()]+)[）)]\s*$", raw_name)
        if m_alias:
            jp_name = m_alias.group(1).strip()
            alias = m_alias.group(2).strip()
        else:
            jp_name = raw_name
            alias = ""

        # 匹配 support.json 并按 supportKey 去重（对齐 hif-xlsx-importer.js）
        matched_sup = None
        if jp_name in sup_exact:
            matched_sup = sup_exact[jp_name]
        elif norm_name(jp_name) in sup_norm:
            matched_sup = sup_norm[norm_name(jp_name)]
        elif jp_name in MANUAL_ALIASES:
            matched_sup = sup_by_key.get(MANUAL_ALIASES[jp_name])

        dedup_card_key = (
            matched_sup["key"]
            if matched_sup and matched_sup.get("key")
            else f"name:{norm_name(jp_name) or raw_name}"
        )
        if dedup_card_key in seen_card_keys:
            continue
        seen_card_keys.add(dedup_card_key)

        if matched_sup:
            match_ok += 1
        else:
            unmatched_names.append(jp_name)

        plan = int(c1[r].get("E", (0, None))[0] or 0)      # 0通用 1感性 2理性 3非凡
        is_sp = int(c1[r].get("F", (0, None))[0] or 0)     # 0/1
        attr = int(c1[r].get("G", (1, None))[0] or 1)      # 1红Vo 2蓝Da 3黄Vi
        pollution = int(c1[r].get("H", (0, None))[0] or 0) # 0/1
        item_note = c1[r].get("I", (None, None))[0]
        item_note = str(item_note).strip() if item_note is not None else ""

        r2 = c2_by_name.get(raw_name)
        r3 = c3_by_name.get(raw_name)
        if r2 is None or r3 is None:
            missing_sh = []
            if r2 is None:
                missing_sh.append("第二属性比较")
            if r3 is None:
                missing_sh.append("第三属性比较")
            raise ValueError(f"工作表「{'/'.join(missing_sh)}」缺少卡片: R{r} {raw_name}")

        raw_d = [
            c1[r].get("D", (None, None))[1],
            c2[r2].get("D", (None, None))[1],
            c3[r3].get("D", (None, None))[1],
        ]
        raw_j = [
            c1[r].get("J", (None, None))[1],
            c2[r2].get("J", (None, None))[1],
            c3[r3].get("J", (None, None))[1],
        ]
        if not all(raw_d) or not all(raw_j):
            raise ValueError(f"卡片缺少 D 列或 J 列公式: R{r} {raw_name}")

        d_formulas = [strip_row_tiebreak(f) for f in raw_d]
        j_formulas = [strip_row_tiebreak(f) for f in raw_j]

        lb_target = extract_lb_cell_from_cmp_formula(wb, d_formulas[0])
        if not lb_target:
            raise ValueError(f"无法识别破数单元格: R{r} {raw_name} -> {d_formulas[0]}")

        # 分别按 0~4 破展开含道具(withItem)和不含道具(noItem)两种模式表达式
        exprs_no_item = {}
        exprs_with_item = {}
        has_item_bonus = any("路线" in df and "B4" in df for df in d_formulas)

        cmp_targets = [
            (ASTParser(tokenize(d_formulas[0])).parse(), "第一属性比较", r),
            (ASTParser(tokenize(d_formulas[1])).parse(), "第二属性比较", r2),
            (ASTParser(tokenize(d_formulas[2])).parse(), "第三属性比较", r3),
        ]
        exp_no = FormulaExpander(wb, item_on=False)
        exp_yes = FormulaExpander(wb, item_on=True)

        # 直接对比较表 D 列公式（已剥离 -ROW()*0.00001）分别固定 item_on=False / True 展开
        for lb in range(5):
            slot_no = []
            slot_yes = []
            for d_ast, cmp_sh, cmp_r in cmp_targets:
                v_no = exp_no.eval_ast(d_ast, cmp_sh, lb, lb_target, cmp_r)
                v_yes = exp_yes.eval_ast(d_ast, cmp_sh, lb, lb_target, cmp_r)
                slot_no.append(v_no.expr)
                slot_yes.append(v_yes.expr)
            exprs_no_item[str(lb)] = slot_no
            exprs_with_item[str(lb)] = slot_yes

        # 自检：用 lb=4 的展开公式对比各比较表 J 列满破公式（使用纯 AST 安全求值器，零 eval）
        for slot_idx, (jf, cmp_sh, cmp_r) in enumerate(
            [(j_formulas[0], "第一属性比较", r), (j_formulas[1], "第二属性比较", r2), (j_formulas[2], "第三属性比较", r3)]
        ):
            ast_j = ASTParser(tokenize(jf)).parse()
            for item_on in (False, True):
                j_expr = FormulaExpander(wb, item_on=item_on).eval_ast(ast_j, cmp_sh, 4, lb_target, cmp_r).expr
                d_expr = exprs_with_item["4"][slot_idx] if item_on else exprs_no_item["4"][slot_idx]
                for seika_on in (False, True):
                    env = {"R": r_test, "calc_seika": seika_on, "calc_item": item_on}
                    val_j = float(safe_eval_expr(j_expr, env))
                    val_d = float(safe_eval_expr(d_expr, env))
                    self_check_total += 1
                    if math.isfinite(val_j) and math.isfinite(val_d) and abs(val_j - val_d) <= 1e-6:
                        self_check_pass += 1
                    else:
                        typo_sig = f"{jp_name}:{slot_idx + 1}:{1 if item_on else 0}:{1 if seika_on else 0}"
                        if typo_sig in KNOWN_EXCEL_J_TYPOS:
                            known_self_check_typos += 1
                        else:
                            unexpected_self_check_failures.append(
                                {
                                    "row": r,
                                    "jpName": jp_name,
                                    "rawName": raw_name,
                                    "supportKey": matched_sup["key"] if matched_sup else None,
                                    "slot": slot_idx + 1,
                                    "itemOn": item_on,
                                    "seikaOn": seika_on,
                                    "valD": val_d,
                                    "valJ": val_j,
                                }
                            )
                            print(
                                f"[偏差警告] R{r} {raw_name} slot={slot_idx+1} "
                                f"item={item_on} seika={seika_on}: D={val_d} vs J={val_j}"
                            )

        # 抽取出该卡依赖了哪些 路线 变量，便于分析词条特性
        all_code = " ".join(exprs_with_item["4"])
        deps = sorted(set(re.findall(r"R\['(B\d+)'\]", all_code)))

        cards.append(
            {
                "id": r,
                "rawName": raw_name,
                "jpName": jp_name,
                "alias": alias,
                "supportKey": matched_sup["key"] if matched_sup else None,
                "rarity": int(matched_sup["rarity"]) if matched_sup else None,
                "plan": plan,
                "isSp": is_sp,
                "attr": attr,
                "pollution": pollution,
                "itemNote": item_note,
                "hasItemBonus": has_item_bonus,
                "isMiniDrink": jp_name == "ふわふわでワクワク",
                "deps": deps,
                "exprs": {
                    "noItem": exprs_no_item,
                    "withItem": exprs_with_item,
                },
            }
        )

    out = {
        "source": os.path.basename(xlsx_path),
        "cardCount": len(cards),
        "supportMatchCount": match_ok,
        "unmatchedNames": unmatched_names,
        "selfCheckPassed": self_check_pass,
        "selfCheckTotal": self_check_total,
        "knownSelfCheckTypos": known_self_check_typos,
        "unexpectedSelfCheckFailures": unexpected_self_check_failures,
        "cards": cards,
    }
    OUT_JSON.write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"成功提取 {len(cards)} 张支援卡 -> {OUT_JSON}")
    print(f"support.json 匹配: {match_ok}/{len(cards)}")
    print(
        f"满破公式自检 (4破展开 vs J列, 含道具开关×塞卡开关×三槽位): "
        f"{self_check_pass}/{self_check_total} "
        f"(已知J列笔误: {known_self_check_typos}, 非预期失败: {len(unexpected_self_check_failures)})"
    )


if __name__ == "__main__":
    main()
