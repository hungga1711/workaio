<p align="center"><img src="docs/assets/logo.svg" width="72" height="72" alt="Workaio logo"></p>

<h1 align="center">Workaio</h1>

<p align="center"><strong>Làm việc theo cách mới, cùng AI.</strong><br>Việc, chat và AI của công ty trong một ứng dụng, trên máy chủ của bạn.</p>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue.svg"></a>
  <a href="https://github.com/hungga1711/workaio/pkgs/container/workaio"><img alt="Container image" src="https://img.shields.io/badge/ghcr.io-hungga1711%2Fworkaio-blue?logo=docker"></a>
  <a href="https://github.com/hungga1711/workaio/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/hungga1711/workaio?style=flat"></a>
</p>

<p align="center">
  <a href="https://workaio.hungga1711.dev/live-demo"><strong>Dùng thử bản demo</strong></a> ·
  <a href="#cài-một-dòng">Cài đặt</a> ·
  <a href="https://workaio.hungga1711.dev/docs">Tài liệu</a> ·
  <a href="#đóng-góp">Đóng góp</a>
  <br>
  <a href="README.md">English</a> · <a href="README.zh.md">中文</a> · <a href="README.es.md">Español</a>
</p>

![Workaio: AI › Quy trình, một quy trình đo trước và sau, và lượt chạy của agent trên một việc](docs/assets/hero.png)

Đội của bạn đã trả tiền ChatGPT hay Claude. Workaio là nơi biến nó thành cách làm việc mới: bạn quyết định bước nào AI
làm, giao hẳn việc cho agent, và thấy từ chính công việc xem có nhanh hơn không.

## Cài một dòng

Cần một máy chủ có Docker, 2 nhân CPU, 2 GB RAM và 20 GB ổ đĩa.

```bash
curl -fsSL https://raw.githubusercontent.com/hungga1711/workaio/main/infra/production/install.sh | sh
```

Mở địa chỉ nó in ra, tạo công ty, mời đội và kết nối AI ở **AI › Kết nối**. Một image, một Postgres, không cần dịch vụ
ngoài. Sao lưu, nâng cấp, HTTPS và mọi thiết lập: [hướng dẫn tự host](infra/production/README.md).

## Bạn có gì

### Thiết kế lại quy trình, rồi đo nó

Chọn việc lặp lại ("trả lời ticket khách hàng", "sửa lỗi được báo"), sắp ai làm từng bước (AI, người, agent, người
duyệt) và chuyển sang cách mới. Workaio so thời gian hoàn thành, tỉ lệ đúng hạn và phần AI làm trước và sau, từ việc
thật, và nói rõ khi còn quá ít việc để kết luận.

![Một quy trình đo trước và sau](docs/assets/readme/processes.png)

### Giao việc cho agent, và xem nó làm

Giao việc cho một workflow. Agent làm từng bước, hỏi người khi chưa chắc, chờ duyệt ở chỗ bạn muốn, và để kết quả ngay
trên việc. Bản đồ agent cho thấy từng bước, đầu vào, đầu ra và đã chờ bao lâu.

![Lượt chạy của agent trên một việc, từng bước](docs/assets/readme/agent-map.png)

### Mọi thứ đội cần, ở một chỗ

Trang chủ cho thấy ai cần giúp, việc gì chờ bạn quyết và đội dùng AI tuần này ra sao. Xung quanh: việc và dự án, chat và
gọi, họp, đề xuất và duyệt, chấm công và nghỉ phép, tài liệu và bảng trắng. Hỏi AI về bất kỳ điều gì; nó trả lời trong
đúng quyền của người hỏi.

![Trang chủ: hôm nay, AI tuần này, lịch họp, việc và đội](docs/assets/readme/home.png)

### AI của bạn, dữ liệu của bạn

- **AI nào cũng được:** API key (OpenAI, Anthropic, Gemini…), máy chủ tương thích OpenAI, hoặc Claude Code, Codex và
  Ollama trên máy của nhân viên, kết nối bằng một dòng dán vào.
- **Máy chủ của bạn:** không gửi gì cho chúng tôi hay bên thứ ba. Một bản cài là một công ty.
- **Lưới an toàn:** dữ liệu nhạy cảm được che hoặc chặn trước khi tới AI, và mọi lượt gọi AI đều được ghi lại.
- **Mã nguồn mở:** giấy phép MIT. Dùng, sửa, host cho người khác đều được.

## Đóng góp

```bash
git clone https://github.com/hungga1711/workaio && cd workaio
pnpm install && pnpm build:packages && cp .env.example .env
pnpm infra:up && pnpm migrate
pnpm dev:server                          # backend :4000
pnpm --filter @workaio/web dev         # http://localhost:3000/setup
```

Bắt đầu với [CONTRIBUTING.md](CONTRIBUTING.md), rồi [docs/](docs/README.md) để hiểu cách nó được xây.
Lỗi bảo mật: [SECURITY.md](SECURITY.md).

## Giấy phép

[MIT](LICENSE)
