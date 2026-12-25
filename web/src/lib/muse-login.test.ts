import assert from "node:assert/strict";
import test from "node:test";
import { addedMuseAccount, parseMuseLogin } from "./muse-login";

const email = "customer+1@example.org";
const url = "https://mail.example.org/a/" + email;

test("聊天链接分成网址和邮箱时可还原，拒绝伪装的链接", () => {
    const base = "https://mail.example.org/a/";
    const link = "[" + email + "](mailto:" + email + ' "给TA写信")';
    const input = "账号：" + link + "----验证码网址：[" + base + "](" + base + ")" + link;
    assert.equal(parseMuseLogin(input).email, email);
    assert.equal(parseMuseLogin(input).url?.href, url);
    assert.equal(parseMuseLogin(email + "----[" + url + "](" + url + ")").url?.href, url);
    assert.ok(parseMuseLogin(input.replace("](" + base, "](https://wrong.example.org/")).error);
    assert.ok(parseMuseLogin(input.replace("mailto:", "mailto:wrong")).error);
});

test("支持账号和网址、中文标签、分行以及单独邮箱", () => {
    for (const s of [email + "----" + url, "账号：" + email + "----验证码网址：" + url, email + "\r\n" + url]) {
        assert.equal(parseMuseLogin(s).email, email);
        assert.equal(parseMuseLogin(s).url?.href, url);
    }
    assert.deepEqual(parseMuseLogin(email), { email });
});

test("拒绝多账号、不安全链接和错配邮箱", () => {
    for (const s of ["", "http://mail.example.org", "javascript:alert(1)", "https://127.0.0.1/",
        "https://u:p@mail.example.org", "https://mail.example.org/a/other%40example.org", url + "\n" + email]) {
        assert.ok(parseMuseLogin(email + "----" + s).error);
    }
});

test("只认匹配的新增账号，数量不变也能识别", () => {
    const ids = new Set(["a"]);
    const rows = [{ id: "b", label: "新账号" }, { id: "c", label: "其他" }];
    assert.equal(addedMuseAccount(ids, rows, "新账号"), rows[0]);
    assert.equal(addedMuseAccount(ids, rows, ""), undefined);
    assert.equal(addedMuseAccount(ids, rows.slice(1), "新账号"), undefined);
    assert.equal(addedMuseAccount(ids, rows.slice(0, 1), "新账号"), rows[0]);
});
