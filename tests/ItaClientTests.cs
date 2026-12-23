using System.Net;
using System.Text;
using Xunit;

namespace ItaWorkHours.Tests;

public sealed class ItaClientTests
{
    [Theory]
    [InlineData("external", "2", "TaskDetails.aspx", true)]
    [InlineData("external", "1", "TaskDetails.aspx", false)]
    [InlineData("internal", "0", "InnerTaskDetails.aspx", false)]
    [InlineData("internal", "null", "InnerTaskDetails.aspx", false)]
    public async Task Own_prefix_depends_on_task_type_and_not_on_page(string type, string taskType, string page, bool prefixed)
    {
        using var client = new ItaClient(new FakeIta($$"""{"code":123,"type":"{{type}}","taskType":{{taskType}},"title":"Назва","bodyHtml":"","workLogName":" Назва для журналу "}"""),
            () => new ItaCredentials("user", "password"));
        var task = await client.Find(123, default);

        Assert.Equal($"https://support.it-enterprise.com/{page}?TaskCode=123", task!.Url);
        Assert.Equal(prefixed ? "Відповідь на Online-звернення https://support.it-enterprise.com/TaskDetails.aspx?TaskCode=123 ;" : "", task.OwnPluPrefix);
        Assert.Equal("Назва для журналу", task.WorkLogName);
    }

    private sealed class FakeIta(string task) : HttpMessageHandler, IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(this, disposeHandler: false) { BaseAddress = new Uri("https://ita.test/ws/api/") };

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(request.RequestUri!.AbsolutePath.EndsWith("/login", StringComparison.Ordinal)
                    ? """{"Success":true,"Ticket":"t","UserName":"u"}""" : task, Encoding.UTF8, "application/json")
            });
    }
}
