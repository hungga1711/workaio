<a href="https://workaio.hungga1711.dev/live-demo"><img src="docs/assets/hero.png" alt="Workaio. Làm việc theo cách mới, cùng AI. Workaio: quy trình thiết kế lại cùng AI, một quy trình đo trước và sau, và lượt chạy của agent trên một việc"></a>

<p align="center">
  <a href="https://workaio.hungga1711.dev/live-demo"><img alt="Dùng thử bản demo" src="https://img.shields.io/badge/D%C3%B9ng%20th%E1%BB%AD%20b%E1%BA%A3n%20demo-4F46E5?style=for-the-badge" height="40"></a>
  &nbsp;&nbsp;
  <a href="#install"><img alt="Cài bằng một dòng" src="https://img.shields.io/badge/C%C3%A0i%20b%E1%BA%B1ng%20m%E1%BB%99t%20d%C3%B2ng-475569?style=for-the-badge" height="40"></a>
</p>

<p align="center"><sub>Bản demo mở ngay trong trình duyệt với một công ty mẫu. Không cần đăng ký.</sub></p>

<p align="center">
  <a href="LICENSE"><img alt="MIT" src="https://img.shields.io/badge/license-MIT-blue.svg"></a>
  <a href="https://github.com/hungga1711/workaio/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/hungga1711/workaio?style=flat"></a>
  <a href="https://github.com/hungga1711/workaio/pkgs/container/workaio"><img alt="Docker image" src="https://img.shields.io/badge/ghcr.io-workaio-blue?logo=docker"></a>
  <br>
  <a href="README.md">English</a> · <a href="README.zh.md">中文</a> · <a href="README.es.md">Español</a>
</p>

Đội của bạn đã trả tiền cho ChatGPT hay Claude. Phần lớn thời gian nó nằm ở một tab trình duyệt, bên cạnh công việc. **Workaio đưa nó vào trong công việc:** bạn quyết định bước nào AI làm, giao trọn việc cho agent, và đọc kết quả từ chính các việc của mình thay vì đoán.

## Workaio làm gì

### 1 · Thiết kế lại một quy trình, rồi đo nó

Chọn một việc lặp lại: trả lời ticket, sửa lỗi, viết bài ra mắt. Sắp xếp ai làm từng bước (AI, người, agent, người duyệt) rồi chuyển sang cách mới. Workaio so thời gian hoàn thành, tỉ lệ đúng hạn, phần AI làm và số lần làm lại, trước và sau, từ việc thật, và nói rõ khi còn quá ít việc để kết luận.

<a href="https://workaio.hungga1711.dev/live-demo/app/ai/processes"><img src="docs/assets/readme/process.png" alt="Thiết kế lại một quy trình, rồi đo nó"></a>

### 2 · Giao việc cho agent và xem từng bước

Giao một việc cho workflow (có sẵn 22 mẫu, hoặc tự dựng). Agent làm từng bước, hỏi người khi chưa chắc, dừng chờ duyệt ở chỗ bạn muốn, và để kết quả ngay trên việc. Bản đồ cho thấy đầu vào, đầu ra và mỗi bước đã chờ người bao lâu.

<a href="https://workaio.hungga1711.dev/live-demo/app/ai/workflows"><img src="docs/assets/readme/agents.png" alt="Giao việc cho agent và xem từng bước"></a>

### 3 · Hỏi về chính công ty bạn

Hỏi bằng lời thường. AI đọc việc, tài liệu, cuộc họp và chat **trong đúng quyền của người hỏi**, nêu nguồn, và hỏi lại trước khi thay đổi bất cứ điều gì.

<a href="https://workaio.hungga1711.dev/live-demo/app/ai/ask"><img src="docs/assets/readme/ask.png" alt="Hỏi về chính công ty bạn"></a>

### 4 · Và cả không gian làm việc quanh nó

Một chỗ cho chính công việc, để AI có thứ thật mà làm.

<a href="https://workaio.hungga1711.dev/live-demo/app/work/tasks"><img src="docs/assets/readme/board.png" alt="Và cả không gian làm việc quanh nó"></a>

<table>
<tr><td><b>Việc & dự án</b></td><td>Bảng, danh sách, Gantt, mục tiêu, trường tuỳ chỉnh</td></tr>
<tr><td><b>Chat & gọi</b></td><td>Kênh, luồng, tin nhắn riêng, gọi thoại và video</td></tr>
<tr><td><b>Họp</b></td><td>Chương trình, biên bản, việc cần làm thành task</td></tr>
<tr><td><b>Tài liệu & bảng trắng</b></td><td>Trang soạn chung trực tiếp, bảng Excalidraw</td></tr>
<tr><td><b>Đề xuất & duyệt</b></td><td>Nghỉ phép, mua sắm, quyết định có lưu vết</td></tr>
<tr><td><b>Chấm công</b></td><td>Chấm công, nghỉ phép, ngày lễ</td></tr>
</table>

<sub>Ảnh lấy từ công ty mẫu của bản demo.</sub>

## AI của bạn, máy chủ của bạn

- **AI nào cũng được.** API key (OpenAI, Anthropic, Gemini…), máy chủ tương thích OpenAI, hoặc Claude Code, Codex và Ollama trên máy của nhân viên, kết nối bằng một dòng dán vào.
- **Không gì rời khỏi máy chủ của bạn.** Không telemetry, không cần tài khoản với chúng tôi. Một bản cài là một công ty.
- **Lưới an toàn cho dữ liệu nhạy cảm.** Số giấy tờ, số thẻ, mật khẩu và từ khoá riêng của công ty được cảnh báo, che hoặc chặn trước khi tới AI.
- **Không ai đọc prompt của ai.** Quản lý thấy AI được dùng thế nào và có giúp không, không bao giờ thấy nội dung.
- **Giấy phép MIT.** Dùng, sửa, host cho người khác đều được. English, Tiếng Việt, 中文, Español.

<a name="install"></a>

## Cài đặt

```bash
curl -fsSL https://raw.githubusercontent.com/hungga1711/workaio/main/infra/production/install.sh | sh
```

Cần một máy chủ có Docker, 2 nhân CPU, 2 GB RAM và 20 GB ổ đĩa.

1. Chạy dòng lệnh trên. Nó hỏi tên miền rồi khởi động mọi thứ: một image, một Postgres, có sẵn HTTPS.
2. Mở địa chỉ nó in ra và tạo công ty.
3. Kết nối AI ở **AI › Kết nối** và mời đội của bạn.

Muốn xem trước? [Nạp một công ty mẫu](infra/production/README.md) bằng một lệnh. Sao lưu, nâng cấp và mọi thiết lập có trong [hướng dẫn tự host](infra/production/README.md).

## Câu hỏi thường gặp

<details>
<summary><b>Có phải trả tiền gì không?</b></summary>

Không. Workaio dùng giấy phép MIT và không có gói trả phí. Bạn chỉ trả tiền máy chủ và AI mà bạn kết nối; model chạy tại chỗ thì không tốn gì.

</details>

<details>
<summary><b>Không có AI thì dùng được không?</b></summary>

Việc, chat, tài liệu, họp và chấm công chạy độc lập. Quy trình, agent và Hỏi AI cần kết nối một AI, và sẽ nói rõ khi chưa có.

</details>

<details>
<summary><b>Dữ liệu của tôi đi đâu?</b></summary>

Không đi đâu cả. Nó nằm trong Postgres trên máy chủ của bạn. Thứ bạn gửi cho AI chỉ tới AI mà bạn chọn.

</details>

<details>
<summary><b>Công ty có theo dõi được việc dùng AI của nhân viên không?</b></summary>

Chỉ khi quản trị viên bật AI Insights và từng người tự kết nối tiện ích trình duyệt. Mỗi người thấy mọi thứ được ghi về mình, và không ai ngoài họ đọc được prompt của họ.

</details>

## Đóng góp

```bash
git clone https://github.com/hungga1711/workaio && cd workaio
pnpm install && pnpm build:packages && cp .env.example .env
pnpm infra:up && pnpm migrate
pnpm dev:server                          # backend :4000
pnpm --filter @workaio/web dev           # http://localhost:3000/setup
```

Bắt đầu với [CONTRIBUTING.md](CONTRIBUTING.md), rồi [docs/](docs/README.md) để hiểu cách nó được xây. Lỗi bảo mật: [SECURITY.md](SECURITY.md).

## Giấy phép

[MIT](LICENSE)
