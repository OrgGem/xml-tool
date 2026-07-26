# Changelog

## 0.2.1 - 2026-07-26

- Bỏ qua file đuôi lạ có nội dung XML-like nhưng không parse được khi discovery.
- Vẫn báo lỗi parse cho file đuôi XML đã biết và file được chỉ định trực tiếp.

## 0.2.0 - 2026-07-26

- Thêm progress realtime khi discovery và search.
- Hiển thị số file đã kiểm tra/nhận diện, processed/total, phần trăm, matches, errors và tốc độ.
- Ước lượng ETA sau khi bắt đầu xử lý file.
- Progress dùng stderr để giữ stdout JSON/NDJSON machine-readable.
- Thêm `--progress auto|always|never` và `--progress-interval`.
- TUI hiển thị live count trong lúc search.

## 0.1.0 - 2026-07-25

- CLI search/replace/delete/validate/apply và structured rule runner.
- Lossless XML source model với UTF-8/BOM và UTF-16 LE/BE.
- Literal, JavaScript regex Worker, XPath 3.1 và namespace mapping.
- Diff, hash-protected plans, atomic writes, backups và rollback.
- Interactive Ink TUI.
- JSON, NDJSON và MCP stdio toolset.
