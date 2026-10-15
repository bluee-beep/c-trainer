// 10-1 在字符串中查找指定字符 —— 参考解（翁恺 MOOC / PTA 题集，文章原码整理）
#include <string.h>
#include <stdio.h>

char str[180];

int main()
{
	char ch;
	int i, k, p = 0;
	gets(str);
	k = strlen(str);
	scanf("%c", &ch);
	for ( i=0; i<k; i++ )
	{
		if ( str[i] == ch )
		{
			p = 1;
		}
		if ( p )
		{
			printf("%c", str[i]);
		}
	}
	if ( !p )
	{
		printf("Not found\n");
	}
	else
	{
		printf("\n");
	}

	return 0;
}
