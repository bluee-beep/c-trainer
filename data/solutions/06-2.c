// 06-2 字符串字母大小写转换 —— 参考解（翁恺 MOOC / PTA 题集，文章原码整理）
#include <stdio.h>

int main()
{
	char c;
	c = getchar();
	while(c != '#')
	{
        if(c >= 'a' && c <= 'z')
		{
            c -= 32;
        }
		else if(c >= 'A' && c <= 'Z')
		{
            c += 32;
        }
        printf("%c", c);
        c = getchar();
	}

	return 0;
}
