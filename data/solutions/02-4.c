// 02-4 BCD解密 —— 参考解（翁恺 MOOC / PTA 题集，文章原码整理）
 #include <stdio.h>

int main()
 {
 	int i;
 	scanf("%d", &i);
 	int t = i % 16 + i / 16 * 10;
 	printf("%d", t);
 	return 0;
 }
