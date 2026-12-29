package lane;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

/** Source text helpers. All results keep the length of the input, so offsets stay valid. */
final class Source {
	private static final long MAX_BYTES = 2_000_000;

	private Source() {
	}

	/** Reads UTF-8, or MS949 when the file is not valid UTF-8. Very large files give an empty text. */
	static String read(Path file) throws IOException {
		if (Files.size(file) > MAX_BYTES) {
			return "";
		}
		byte[] bytes = Files.readAllBytes(file);
		try {
			return StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString();
		} catch (CharacterCodingException e) {
			return new String(bytes, Charset.forName("MS949"));
		}
	}

	/** Replaces Java comments, and string contents too when asked, with blanks. */
	static String blank(String java, boolean strings) {
		char[] c = java.toCharArray();
		for (int i = 0; i < c.length; i++) {
			if (c[i] == '/' && i + 1 < c.length && c[i + 1] == '/') {
				while (i < c.length && c[i] != '\n') {
					c[i++] = ' ';
				}
			} else if (c[i] == '/' && i + 1 < c.length && c[i + 1] == '*') {
				int end = java.indexOf("*/", i + 2);
				end = end < 0 ? c.length : end + 2;
				for (; i < end; i++) {
					if (c[i] != '\n') {
						c[i] = ' ';
					}
				}
				i--;
			} else if (c[i] == '"' || c[i] == '\'') {
				char quote = c[i];
				for (i++; i < c.length && c[i] != quote && c[i] != '\n'; i++) {
					boolean escape = c[i] == '\\' && i + 1 < c.length;
					if (strings) {
						c[i] = ' ';
					}
					if (escape) {
						i++;
						if (strings) {
							c[i] = ' ';
						}
					}
				}
			}
		}
		return new String(c);
	}

	/** Position just after the bracket that closes the one at {@code open}. The text must have strings blanked. */
	static int close(String code, int open) {
		char a = code.charAt(open);
		char b = a == '{' ? '}' : ')';
		int depth = 0;
		for (int i = open; i < code.length(); i++) {
			if (code.charAt(i) == a) {
				depth++;
			} else if (code.charAt(i) == b && --depth == 0) {
				return i + 1;
			}
		}
		return code.length();
	}
}
