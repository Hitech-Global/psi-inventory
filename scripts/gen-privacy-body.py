#!/usr/bin/env python3
"""
docx → privacy.html 正文生成器（一次性工具，不入库）

把 Word 版的隐私政策转成静态 HTML 正文，套用 web/privacy.html 既有的
CSS 类与排版规范（苹果风格静态页，页面无脚本、无外部资源）。

用法：
  "$TENCENT_DOCX_PYTHON" scripts/gen-privacy-body.py <docx> <out-body.html>

设计要点：
  · 复用既有 class 体系（cover / section / toc / table-caption / doc-list / doc-end），
    不引入新样式 —— head 里的 <style> 是固定的，不在本次改动范围内。
  · 目录锚点沿用「sec-<slug>" 的既有命名规则，保证深链接不失效。
  · 邮箱与链接自动转成可点击的 <a>。
  · 正文两端对齐（CSS 里 p{text-align:justify} 已处理）。
"""

import html
import re
import sys

from tencent_docx import Document
from tencent_docx.shared import Pt


# ---------------------------------------------------------------------------
# 文本工具
# ---------------------------------------------------------------------------

EMAIL_RE = re.compile(r'[\w.+-]+@[\w-]+\.[\w.-]+')
URL_RE = re.compile(r'https?://[^\s,;)"\']+')


def esc(text):
    return html.escape(text, quote=False)


def slugify(text):
    """把标题转成锚点 id：与既有页面的 sec-<slug> 规则一致。"""
    s = text.lower()
    s = re.sub(r'[^a-z0-9]+', '-', s)
    return s.strip('-')


def inline(text):
    """
    转义 + 把邮箱/链接变成可点击元素。

    ★ 尾随标点不能被吞进链接
      正文里常出现「…can be reached at martin@hitechasia.top.」这种写法，
      句点属于句子而不是地址。若直接把句点包进 <a>，
      链接会变成 mailto:martin@hitechasia.top.（末尾多一个点），
      点开会弹到错误地址。所以先剥掉尾随标点，链接后再补回去。
    """
    out = esc(text)
    tokens = []

    def keep_email(m):
        addr = m.group(0)
        trail = ''
        while addr and addr[-1] in '.,;:!?)':
            trail = addr[-1] + trail
            addr = addr[:-1]
        if not addr:
            return m.group(0)
        tokens.append(f'<a href="mailto:{addr}">{addr}</a>')
        return f'\x00{len(tokens)-1}\x00{trail}'

    def keep_url(m):
        url = m.group(0)
        trail = ''
        while url and url[-1] in '.,;:!?)':
            trail = url[-1] + trail
            url = url[:-1]
        if not url:
            return m.group(0)
        tokens.append(f'<a href="{url}">{url}</a>')
        return f'\x00{len(tokens)-1}\x00{trail}'

    out = URL_RE.sub(keep_url, out)
    out = EMAIL_RE.sub(keep_email, out)
    out = re.sub(
        r'\x00(\d+)\x00',
        lambda m: tokens[int(m.group(1))],
        out)
    return out


# ---------------------------------------------------------------------------
# docx 读取
# ---------------------------------------------------------------------------

def is_para(o):
    return hasattr(o, 'runs')


def para_text(p):
    if not is_para(p):
        return ''
    return ''.join(r.text for r in p.runs).strip()


def strip_toc_field(p, text):
    """
    剥掉目录行前面的 Word 域代码。

    ★ 为什么要按 run 边界处理
      域代码（TOC \\o "1-2" \\h \\z \\u）是**独立的 run**，
      条目文本在下一个 run 里。用整段正则去切会有两个坑：
        · 非贪婪的 [^0-9]*? 可能匹配空，剥不掉
        · 域代码里含数字（"1-2"）时，容易切错位置
      直接看 run 边界最可靠。
    """
    if 'TOC' not in text:
        return text
    runs = list(p.runs)
    for i, r in enumerate(runs):
        if 'TOC' in r.text:
            # 从域代码 run 之后开始拼
            rest = ''.join(rr.text for rr in runs[i + 1:])
            if rest.strip():
                return rest.strip()
    # 兜底：整段正则
    return TOC_FIELD_PREFIX_RE.sub('', text)


def heading_level(p, text):
    """
    判断段落的标题层级，返回 1/2 或 None。

    ★ 为什么不能靠 style
      这份文档的所有段落 style 都是 'Normal' —— Word 的大纲级别不走段落样式，
      靠 style 判断会把 28 个标题全部当普通正文。

    ★ 实际特征
      标题段：全部 run 加粗 + 以「编号 + 空格 + 标题」开头
      一级标题字号 177800 EMU（14pt），二级 146050（11.5pt）
    """
    if not re.match(r'^\d+(?:\.\d+)*\s{1,3}\S', text):
        return None
    runs = [r for r in p.runs if r.text.strip()]
    if not runs or not all(r.font.bold for r in runs):
        return None
    size = None
    for r in runs:
        if r.font.size:
            size = r.font.size
            break
    if size is None:
        return 1
    # 14pt 以上算一级，否则二级
    return 1 if size >= 170000 else 2


def table_rows(t):
    """表格 → [[cell_text, ...], ...]"""
    rows = []
    for row in t.rows:
        cells = []
        for cell in row.cells:
            cells.append(' '.join(para_text(p) for p in cell.paragraphs).strip())
        rows.append(cells)
    return rows


def cell_has_header(t):
    """首行是否是表头（加粗或使用 header 样式）。"""
    try:
        for cell in t.rows[0].cells:
            for p in cell.paragraphs:
                for r in p.runs:
                    if r.font.bold:
                        return True
                st = getattr(p, 'style', None)
                if (getattr(st, 'name', '') or '').lower() == 'header':
                    return True
    except Exception:
        pass
    return False


# ---------------------------------------------------------------------------
# 段落分类
# ---------------------------------------------------------------------------

SECTION_RE = re.compile(r'^\s*(\d+(?:\.\d+)*)\s{1,3}(\S.*)$')
# 目录首项可能带 Word 域代码前缀（TOC \o "1-2" \h \z \u），先剥掉。
# 域代码与条目文本之间没有空格（"...\\u1  Introduction"），所以要按
# 「域代码到第一个数字为止」来切，而不是按空白切。
TOC_FIELD_PREFIX_RE = re.compile(r'^\s*TOC\b[^0-9]*?(?=\d)')
TOC_LINE_RE = re.compile(r'^\s*(\d+(?:\.\d+)*)\s{1,3}(.+?)\t+(\d+)\s*$')


def main():
    if len(sys.argv) < 3:
        print(__doc__)
        sys.exit(1)
    src, dst = sys.argv[1], sys.argv[2]

    doc = Document(src)
    items = list(doc.iter_inner_content())

    # ---- 封面信息 ----
    cover_title = ''
    cover_sub = ''
    cover_meta = ''          # "Document number: PP-2026-01   |   Version 1.0"
    cover_lead = ''
    cover_kv = []            # [(label, value)] 封面信息表

    # ---- 目录 ----
    toc_rows = []            # [(level, number, title, page)]

    # ---- 正文 ----
    body = []                # HTML 片段

    i = 0
    n = len(items)

    # 封面区在文档里的固定结构（第 4-8 项）：
    #   4 标题 / 5 副标题 / 6 封面信息表 / 7 文档号 / 8 导语
    # 但空段落的数量可能变，所以按内容定位而不是按固定下标。
    def take_next_table(start):
        """从 start 起找第一个表格，返回 (rows, 下一个下标)。"""
        j = start
        while j < n and type(items[j]).__name__ != 'Table':
            j += 1
        if j >= n:
            return [], start
        return table_rows(items[j]), j + 1

    # 标题与副标题：封面里前两个非空段落
    cover_title = ''
    cover_sub = ''
    cover_meta = ''
    cover_lead = ''
    cover_kv = []

    j = 0
    seen_text = 0
    while j < n and seen_text < 2:
        if is_para(items[j]):
            t = para_text(items[j])
            if t:
                if seen_text == 0:
                    cover_title = t
                else:
                    cover_sub = t
                seen_text += 1
        j += 1

    # 封面信息表（标题/副标题之后的第一个表格）
    kv_rows, i = take_next_table(j)
    for row in kv_rows:
        if len(row) >= 2:
            cover_kv.append((row[0], row[1]))

    # 文档号与导语（表格之后的段落）
    while i < n and is_para(items[i]):
        t = para_text(items[i])
        if t.startswith('Document number:'):
            cover_meta = t
            i += 1
        elif t:
            cover_lead = t
            i += 1
            break
        else:
            i += 1
        if cover_meta and cover_lead:
            break

    # 跳过封面区剩余内容，直到 Document Control
    while i < n and not (is_para(items[i]) and para_text(items[i]) == 'Document Control'):
        i += 1

    # 正文主循环
    pending_caption = None   # "Table N  xxx"
    in_toc = False
    seen_toc = False

    while i < n:
        o = items[i]

        # ---- 表格 ----
        if type(o).__name__ == 'Table':
            rows = table_rows(o)
            if not rows:
                i += 1
                continue
            has_head = cell_has_header(o)
            body.append('<div class="table-wrap">')
            body.append('<table>')
            if has_head:
                body.append('<thead><tr>' +
                            ''.join(f'<th>{inline(c)}</th>' for c in rows[0]) +
                            '</tr></thead><tbody>')
                rest = rows[1:]
            else:
                body.append('<tbody>')
                rest = rows
            for r in rest:
                body.append('<tr>' +
                            ''.join(f'<td>{inline(c)}</td>' for c in r) +
                            '</tr>')
            body.append('</tbody></table></div>')
            i += 1
            continue

        # ---- 段落 ----
        t = para_text(o)
        if not t:
            i += 1
            continue

        # 目录行（含制表符 + 页码）
        t_toc = strip_toc_field(o, t)
        m = TOC_LINE_RE.match(t_toc)
        if m:
            num, title, page = m.group(1), m.group(2), m.group(3)
            level = 2 if '.' in num else 1
            toc_rows.append((level, num, title, page))
            in_toc = True
            seen_toc = True
            i += 1
            continue

        # 目录里的附录项（无数字编号）：'Appendix A  Sub-processor Register\t8'
        m_app = re.match(r'^\s*(Appendix\s+[A-Z])\s{1,3}(.+?)\t+(\d+)\s*$', t_toc)
        if m_app:
            num, title, page = m_app.group(1), m_app.group(2), m_app.group(3)
            toc_rows.append((1, num, title, page))
            in_toc = True
            seen_toc = True
            i += 1
            continue

        # 目录标题
        if t == 'Table of Contents':
            in_toc = True
            i += 1
            continue

        if in_toc:
            # 目录区结束 → 交给下面的正文逻辑。
            #
            # ★ 判据是「带制表符」而不是「长得像编号」
            #   目录行形如 '1  Introduction and Scope\t1'（末尾有制表符+页码），
            #   而正文标题是 '1  Introduction and Scope'（没有制表符）。
            #   只看「是否以数字编号开头」会误判 —— 正文第一章也是 '1  Introduction...'
            #   格式完全一样，会被当成目录行吞掉，导致该章节在页面上消失。
            if not seen_toc:
                in_toc = False
            elif '\t' in t:
                i += 1
                continue
            else:
                in_toc = False

        # 表标题
        # ★ 编号要允许小数点
        #   附录里的表是 'Table A.1  Sub-processors'，
        #   只匹配 ^Table\s+\d+ 会漏掉它 → 附录表在页面上没有标题。
        if re.match(r'^Table\s+(?:[A-Z](?:\.\d+)?|\d+(?:\.\d+)*)\s{1,3}\S', t):
            body.append(f'<p class="table-caption">{inline(t)}</p>')
            i += 1
            continue

        # Document Control：加粗、无编号，但它是正式章节 → h2
        if t == 'Document Control':
            body.append('<h2 class="section" id="sec-document-control">Document Control</h2>')
            i += 1
            continue

        # 附录标题（'Appendix A  Sub-processor Register'，无数字编号）
        m_app_h = re.match(r'^\s*(Appendix\s+[A-Z])\s{1,3}(.+)$', t)
        if m_app_h and any(r.font.bold for r in o.runs if r.text.strip()):
            num, title = m_app_h.group(1), m_app_h.group(2)
            sid = 'sec-' + slugify(title)   # 与目录保持一致
            body.append(f'<h2 class="section" id="{sid}">{inline(num)}  {inline(title)}</h2>')
            i += 1
            continue

        # 标题（按加粗 + 字号分级）
        lvl = heading_level(o, t)
        if lvl:
            m3 = SECTION_RE.match(t)
            num, title = m3.groups() if m3 else (None, t)
            sid = 'sec-' + slugify(title)   # 锚点只用标题文本，不含编号
            label = f'{num}  {title}' if num else title
            if lvl == 1:
                body.append(f'<h2 class="section" id="{sid}">{inline(label)}</h2>')
            else:
                body.append(f'<h3 id="{sid}">{inline(label)}</h3>')
            i += 1
            continue

        # 项目符号列表
        style_name = (getattr(getattr(o, 'style', None), 'name', '') or '').lower()
        if 'list' in style_name:
            lis = []
            while i < n and type(items[i]).__name__ == 'Paragraph':
                st = (getattr(getattr(items[i], 'style', None), 'name', '') or '').lower()
                if 'list' not in st:
                    break
                lt = para_text(items[i])
                if lt:
                    lis.append(f'<li>{inline(lt)}</li>')
                i += 1
            body.append('<ul class="doc-list">' + ''.join(lis) + '</ul>')
            continue

        # 普通正文
        body.append(f'<p>{inline(t)}</p>')
        i += 1

    # ---- 组装封面 ----
    cover = []
    cover.append('<header class="cover">')
    cover.append(f'<h1 class="doc-title">{inline(cover_title)}</h1>')
    if cover_sub:
        cover.append(f'<p class="subtitle">{inline(cover_sub)}</p>')
    if cover_kv:
        cover.append('<div class="table-wrap"><table class="kv"><tbody>')
        for k, v in cover_kv:
            cover.append(f'<tr><td>{inline(k)}</td><td>{inline(v)}</td></tr>')
        cover.append('</tbody></table></div>')
    if cover_meta:
        cover.append(f'<p class="docnum">{inline(cover_meta)}</p>')
    if cover_lead:
        cover.append(f'<p class="cover-lead">{inline(cover_lead)}</p>')
    cover.append('</header>')

    # ---- 组装目录 ----
    toc = []
    if toc_rows:
        toc.append('<nav class="toc"><h2 class="section">Table of Contents</h2><ul class="toc-list">')
        for level, num, title, page in toc_rows:
            # ★ 锚点只由标题文本决定，不含章节编号 ——
            #   正文里 <h2 id="sec-1-introduction-and-scope">（编号+标题）
            #   与目录里 href="#sec-introduction-and-scope"（只有标题）
            #   必须一致，否则深链接失效。
            sid = 'sec-' + slugify(title)
            cls = ' class="toc-sub"' if level == 2 else ''
            toc.append(
                f'<li{cls}><a href="#{sid}"><span class="toc-title">'
                f'{inline(num)}  {inline(title)}</span>'
                f'<span class="toc-dots"></span>'
                f'<span class="toc-page">{inline(page)}</span></a></li>')
        toc.append('</ul></nav>')

    # ---- 合并：封面 → Document Control 段 → 目录 → 其余正文 ----
    # Document Control 段在 body[0]，目录在 body 之前的第一个位置。
    # 这里把目录插到 "Document Control" 章节结束之后（Table 2 之后）。
    final = []
    final.extend(cover)
    seen_dc = False
    inserted_toc = False
    for idx, frag in enumerate(body):
        final.append(frag)
        # 目录插在 Table 2 之后（第二个 table-wrap 结束）——
        # 以出现 "Table of Contents" 标题为界更稳：这里改为在
        # body 中第一次出现 sec- 章节标题前插入。
        if not inserted_toc:
            # 找第一个 h2 section（正文第一章节）之前
            if frag.startswith('<h2 class="section" id="sec-1-'):
                final.extend(toc)
                inserted_toc = True
    if not inserted_toc and toc:
        final.extend(toc)

    final.append('<p class="doc-end">End of document.</p>')

    with open(dst, 'w', encoding='utf-8') as f:
        f.write('\n'.join(final) + '\n')

    print(f'已生成 {dst}')
    print(f'  目录条目: {len(toc_rows)}')
    print(f'  正文片段: {len(body)}')
    print(f'  封面信息表行: {len(cover_kv)}')


if __name__ == '__main__':
    main()
