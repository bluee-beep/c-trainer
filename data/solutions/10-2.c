// 10-2 删除字符串中的子串 —— 参考解（翁恺 MOOC / PTA 题集，文章原码整理）
#include <stdio.h>
#include <string.h>

char s1[81], s2[81];

int main()
{
	int i, k;
	gets(s1);
	gets(s2);
	char *p = strstr(s1, s2);
	while(1)
	{
		char *p = strstr(s1, s2);
		if ( p )
		{
			for ( i=0; i<strlen(p) - strlen(s2); i++ )
			{
				p[i] = p[strlen(s2) + i];
			}
			p[i] = '\0';
	    }
	    else
		{
	    	puts(s1);
	    	break;
		}
	}

	return 0;
}
