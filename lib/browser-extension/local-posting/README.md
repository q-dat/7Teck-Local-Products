# Local Posting Queue — Chrome Side Panel

**Version: 1.3.0**

Side Panel đăng bài gọn ở cạnh phải Chrome. Extension chỉ lưu và hiển thị sản phẩm có `contentType === "technology"`; dữ liệu đã đồng bộ được giữ trong `chrome.storage.local`.

## Giao diện

- Danh mục và thứ tự duyệt được giữ trong cùng một màn hình ngắn.
- Màn hình duyệt giữ một ảnh đại diện sản phẩm; không hiển thị danh sách URL/tên file ảnh, tên sản phẩm hoặc giá. Nội dung Post và phần Liên hệ là các nội dung chính.
- Hiển thị đầy đủ nội dung Post và liên hệ đang chọn. Có thể đổi liên hệ ngay trong Side Panel; lựa chọn được lưu riêng trong extension.
- Các nút có nhãn rõ: Copy Post, Trước, Xác nhận + tải ảnh, Sau.
- Không còn tiêu đề Local Workspace, dòng trạng thái dài hoặc footer giải thích; nội dung dài cuộn bên trong vùng Post/liên hệ thay vì làm tràn Side Panel.

## Luồng xử lý mỗi sản phẩm

1. Nếu item có ảnh, chuyển các file ảnh đang nằm trực tiếp trong thư mục ảnh máy vào thư mục con `_trash`.
2. Copy nội dung Post hoàn chỉnh, gồm mô tả riêng hoặc mô tả chung, liên hệ đã chọn và tối đa 5 hashtag nếu tùy chọn hashtag đang bật.
3. Tải lần lượt `product.images` theo thứ tự, dùng tên `sanpham0001-<id>.jpg` tương tự app.
4. Không tải `internalImages`.

### Liên kết thư mục ảnh máy

Chrome cô lập quyền truy cập thư mục theo origin. Handle thư mục đã lưu trong IndexedDB của website không thể tự dùng lại từ extension. Vì vậy:

1. Nhấn **Thư mục ảnh** trong Side Panel.
2. Chọn đúng thư mục ảnh máy mà ứng dụng Local đang sử dụng.
3. Extension lưu quyền handle trong IndexedDB riêng của extension.
4. Trước mỗi item có ảnh, extension chuyển ảnh hiện tại ở thư mục gốc vào `_trash`, sau đó mới tải ảnh của item.

Nếu chưa liên kết thư mục, thao tác xác nhận sẽ yêu cầu chọn thư mục. Nếu người dùng hủy hoặc Chrome không cấp quyền, extension vẫn tiếp tục copy Post và tải ảnh nhưng báo rằng bước `_trash` đã bị bỏ qua.

## Đồng bộ dữ liệu

1. Cài extension và mở website Local đã tải dữ liệu.
2. Mở Side Panel và nhấn **Đồng bộ**; cấp quyền domain khi Chrome hỏi.
3. Extension lưu snapshot, cài đặt và liên hệ vào bộ nhớ riêng.
4. Có thể đóng website và tiếp tục dùng Side Panel với bản dữ liệu đã lưu. Dữ liệu mới sẽ đồng bộ khi website được mở lại.

## Cài đặt

1. Giải nén ZIP.
2. Mở `chrome://extensions`, bật **Developer mode**.
3. Chọn **Load unpacked** và chọn thư mục `local-posting-extension`.
4. Nhấn biểu tượng extension để mở Side Panel bên phải.

Yêu cầu Chrome desktop có hỗ trợ Side Panel và File System Access API.

## Giới hạn

- Extension không gọi API ứng dụng.
- Lần đầu đồng bộ cần mở website để đọc `localStorage`/IndexedDB theo origin.
- Cần chọn lại thư mục ảnh trong extension một lần; extension không thể tự lấy quyền thư mục mà website đã lưu.
- Ảnh `blob:` chưa được tải trực tiếp qua Chrome Downloads; URL ảnh HTTP(S) được hỗ trợ.
- Xác nhận và trạng thái DONE vẫn được giữ riêng trong extension, không ghi ngược vào ứng dụng.
